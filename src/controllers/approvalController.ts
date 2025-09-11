import { Request, Response } from 'express';
import { getDb } from '../services/database';
import { logger } from '../utils/logger';
import { queueLLMJob, queueAudioGeneration } from '../services/jobProcessor';
import { PubSub } from '@google-cloud/pubsub';

const pubsub = new PubSub();
const TOPIC_NAME = process.env.PUBSUB_TOPIC || 'app-events';

interface ApprovalRequest {
  decision: 'approved' | 'rejected' | 'needs_revision';
  notes?: string;
  rejectionReason?: 'script_rewrite' | 'recording_quality' | 'content_issue';
  feedback?: string;
}

export class ApprovalController {
  // Approve or reject a theme
  async reviewTheme(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const { decision, notes }: ApprovalRequest = req.body;
    const reviewerId = (req.user as any).id;

    try {
      const db = getDb();
      
      // Create review record
      await db('reviews').insert({
        theme_id: id,
        reviewer_id: reviewerId,
        review_type: 'theme_approval',
        decision,
        notes,
      });

      if (decision === 'approved') {
        // Update theme status
        await db('themes')
          .where({ id })
          .update({
            status: 'approved',
            approved_by: reviewerId,
            approved_at: new Date(),
          });

        // Trigger script generation for all 7 days
        const topic = pubsub.topic(TOPIC_NAME);
        await topic.publish(Buffer.from(JSON.stringify({
          type: 'scripts.generate',
          themeId: id,
        })));

        logger.info('Theme approved and scripts generation triggered:', { themeId: id });
      } else if (decision === 'rejected') {
        // Update theme status
        await db('themes')
          .where({ id })
          .update({
            status: 'draft',
          });

        logger.info('Theme rejected:', { themeId: id });
      }

      res.json({ success: true, decision });
    } catch (error) {
      logger.error('Theme review failed:', error);
      res.status(500).json({ error: 'Failed to review theme' });
    }
  }

  // Review a meditation script
  async reviewScript(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const { decision, notes, feedback }: ApprovalRequest = req.body;
    const reviewerId = (req.user as any).id;

    try {
      const db = getDb();
      
      // Create review record
      await db('reviews').insert({
        meditation_id: id,
        reviewer_id: reviewerId,
        review_type: 'script_review',
        decision,
        notes,
        metadata: { feedback },
      });

      if (decision === 'approved') {
        // Trigger audio generation
        await queueAudioGeneration(id);
        
        logger.info('Script approved, audio generation triggered:', { meditationId: id });
      } else if (decision === 'needs_revision') {
        // Create rewrite job
        const [rewriteJob] = await db('llm_jobs')
          .insert({
            type: 'script_rewrite',
            meditation_id: id,
            prompt: { feedback },
            status: 'pending',
          })
          .returning('id');

        await queueLLMJob(rewriteJob.id);
        
        logger.info('Script revision requested:', { meditationId: id });
      }

      res.json({ success: true, decision });
    } catch (error) {
      logger.error('Script review failed:', error);
      res.status(500).json({ error: 'Failed to review script' });
    }
  }

  // Review generated audio
  async reviewAudio(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const { decision, notes, rejectionReason }: ApprovalRequest = req.body;
    const reviewerId = (req.user as any).id;

    try {
      const db = getDb();
      
      // Create review record
      await db('reviews').insert({
        meditation_id: id,
        reviewer_id: reviewerId,
        review_type: 'audio_review',
        decision,
        notes,
        metadata: { rejectionReason },
      });

      if (decision === 'approved') {
        // Mark meditation as ready for publishing
        await db('meditations')
          .where({ id })
          .update({
            status: 'ready',
          });
        
        logger.info('Audio approved, ready for publishing:', { meditationId: id });
      } else if (decision === 'rejected') {
        if (rejectionReason === 'script_rewrite') {
          // Go back to script revision
          await db('meditations')
            .where({ id })
            .update({
              status: 'draft',
            });
        } else if (rejectionReason === 'recording_quality') {
          // Re-generate audio with same script
          await queueAudioGeneration(id);
          
          logger.info('Audio regeneration triggered:', { meditationId: id });
        }
      }

      res.json({ success: true, decision });
    } catch (error) {
      logger.error('Audio review failed:', error);
      res.status(500).json({ error: 'Failed to review audio' });
    }
  }

  // Approve entire week for publishing
  async approveWeek(req: Request, res: Response): Promise<Response | void> {
    const { id } = req.params;
    const reviewerId = (req.user as any).id;

    try {
      const db = getDb();
      
      // Get theme and meditations
      const theme = await db('themes').where({ id }).first();
      if (!theme) {
        return res.status(404).json({ error: 'Theme not found' });
      }

      const meditations = await db('meditations')
        .where({ theme_id: id })
        .orderBy('day_number');

      // Check all meditations are ready
      const notReady = meditations.filter(m => m.status !== 'ready');
      if (notReady.length > 0) {
        return res.status(400).json({ 
          error: 'Not all meditations are ready',
          notReady: notReady.map(m => ({ 
            day: m.day_number, 
            status: m.status 
          }))
        });
      }

      // Calculate publish dates (Monday-Sunday at 5:00 AM CT)
      const weekStart = new Date(theme.week_start_date);
      const publishDates: Date[] = [];
      
      for (let i = 0; i < 7; i++) {
        const publishDate = new Date(weekStart);
        publishDate.setDate(weekStart.getDate() + i);
        publishDate.setHours(5, 0, 0, 0); // 5:00 AM
        publishDates.push(publishDate);
      }

      // Update meditations with scheduled publish times
      for (let i = 0; i < meditations.length; i++) {
        await db('meditations')
          .where({ id: meditations[i].id })
          .update({
            scheduled_publish_at: publishDates[i],
          });
      }

      // Update theme status
      await db('themes')
        .where({ id })
        .update({
          status: 'approved',
          approved_by: reviewerId,
          approved_at: new Date(),
        });

      logger.info('Week approved for publishing:', { 
        themeId: id,
        weekStart: weekStart.toISOString() 
      });

      res.json({ 
        success: true,
        publishSchedule: meditations.map((m, i) => ({
          day: m.day_number,
          title: m.title,
          publishAt: publishDates[i].toISOString(),
        }))
      });
    } catch (error) {
      logger.error('Week approval failed:', error);
      res.status(500).json({ error: 'Failed to approve week' });
    }
  }

  // Get pending approvals
  async getPendingApprovals(_req: Request, res: Response): Promise<void> {
    try {
      const db = getDb();
      
      // Get themes needing approval
      const pendingThemes = await db('themes')
        .where('status', 'review')
        .orderBy('week_start_date');

      // Get meditations needing approval
      const pendingMeditations = await db('meditations')
        .select('meditations.*', 'themes.title as theme_title')
        .join('themes', 'meditations.theme_id', 'themes.id')
        .whereIn('meditations.status', ['generating', 'processing'])
        .orderBy('themes.week_start_date')
        .orderBy('meditations.day_number');

      res.json({
        themes: pendingThemes,
        meditations: pendingMeditations,
      });
    } catch (error) {
      logger.error('Failed to get pending approvals:', error);
      res.status(500).json({ error: 'Failed to get pending approvals' });
    }
  }

  // Get approval history
  async getApprovalHistory(req: Request, res: Response): Promise<void> {
    try {
      const db = getDb();
      const { type, itemId } = req.query;
      
      let query = db('reviews')
        .select('reviews.*', 'users.name as reviewer_name', 'users.email as reviewer_email')
        .join('users', 'reviews.reviewer_id', 'users.id')
        .orderBy('reviews.created_at', 'desc')
        .limit(50);

      if (type === 'theme' && itemId) {
        query = query.where('reviews.theme_id', itemId as string);
      } else if (type === 'meditation' && itemId) {
        query = query.where('reviews.meditation_id', itemId as string);
      }

      const reviews = await query;

      res.json(reviews);
    } catch (error) {
      logger.error('Failed to get approval history:', error);
      res.status(500).json({ error: 'Failed to get approval history' });
    }
  }
}

export const approvalController = new ApprovalController();