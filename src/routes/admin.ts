import { Router } from 'express';
import { ensureAdmin } from '../services/auth';
import { getDb } from '../services/database';
import { logger } from '../utils/logger';
import { approvalController } from '../controllers/approvalController';
import { PubSub } from '@google-cloud/pubsub';

const router = Router();
const pubsub = new PubSub();
const TOPIC_NAME = process.env.PUBSUB_TOPIC || 'app-events';

// Apply admin middleware to all routes
router.use(ensureAdmin);

// Admin dashboard
router.get('/', async (req, res) => {
  try {
    const db = getDb();
    
    // Get statistics
    const [themes, meditations, users] = await Promise.all([
      db('themes').count('* as count').first(),
      db('meditations').count('* as count').first(),
      db('users').count('* as count').first(),
    ]);

    res.render('admin/dashboard', {
      user: req.user,
      stats: {
        themes: themes?.count || 0,
        meditations: meditations?.count || 0,
        users: users?.count || 0,
      },
    });
  } catch (error) {
    logger.error('Admin dashboard error:', error);
    res.status(500).render('error', { message: 'Failed to load dashboard' });
  }
});

// Themes management
router.get('/themes', async (req, res) => {
  try {
    const db = getDb();
    const themes = await db('themes')
      .select('*')
      .orderBy('week_start_date', 'desc')
      .limit(20);

    res.render('admin/themes', {
      user: req.user,
      themes,
    });
  } catch (error) {
    logger.error('Themes list error:', error);
    res.status(500).render('error', { message: 'Failed to load themes' });
  }
});

// Theme detail
router.get('/themes/:id', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const theme = await db('themes').where({ id }).first();
    if (!theme) return res.status(404).render('error', { message: 'Theme not found' });

    const meditations = await db('meditations')
      .where({ theme_id: id })
      .orderBy('day_number', 'asc');

    res.render('admin/theme_detail', { user: req.user, theme, meditations });
  } catch (error) {
    logger.error('Theme detail error:', error);
    res.status(500).render('error', { message: 'Failed to load theme detail' });
  }
});

// Create new theme
router.post('/themes', async (req, res) => {
  try {
    const db = getDb();
    const { title, description, week_start_date } = req.body;

    const [theme] = await db('themes')
      .insert({
        title,
        description,
        week_start_date,
        created_by: req.user.id,
        status: 'draft',
      })
      .returning('*');

    res.json({ success: true, theme });
  } catch (error) {
    logger.error('Theme creation error:', error);
    res.status(500).json({ error: 'Failed to create theme' });
  }
});

// Generate theme content
router.post('/themes/:id/generate', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    // Update theme status
    await db('themes')
      .where({ id })
      .update({ status: 'generating' });

    // Trigger LLM generation job via Pub/Sub
    const topic = pubsub.topic(TOPIC_NAME);
    await topic.publish(Buffer.from(JSON.stringify({
      type: 'theme.generate',
      themeId: id,
    })));

    res.json({ success: true, message: 'Generation started' });
  } catch (error) {
    logger.error('Theme generation error:', error);
    res.status(500).json({ error: 'Failed to start generation' });
  }
});

// Generate 7 scripts (create meditations if missing)
router.post('/themes/:id/scripts/generate', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const theme = await db('themes').where({ id }).first();
    if (!theme) return res.status(404).json({ error: 'Theme not found' });

    const existing = await db('meditations').where({ theme_id: id }).select('day_number');
    const existingSet = new Set(existing.map((r:any)=> r.day_number));

    const inserts:any[] = [];
    for (let day = 1; day <= 7; day++) {
      if (!existingSet.has(day)) {
        inserts.push({ theme_id: id, day_number: day, title: `Day ${day}`, status: 'draft' });
      }
    }
    if (inserts.length) {
      await db('meditations').insert(inserts);
    }

    res.json({ success: true, created: inserts.length });
  } catch (error) {
    logger.error('Scripts generate error:', error);
    res.status(500).json({ error: 'Failed to generate scripts' });
  }
});

// Approve theme
router.post('/themes/:id/approve', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    await db('themes')
      .where({ id })
      .update({
        status: 'approved',
        approved_by: req.user.id,
        approved_at: new Date(),
      });

    // Create review record
    await db('reviews').insert({
      theme_id: id,
      reviewer_id: req.user.id,
      review_type: 'theme_approval',
      decision: 'approved',
      notes: req.body.notes,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error('Theme approval error:', error);
    res.status(500).json({ error: 'Failed to approve theme' });
  }
});

// Schedule week (Mon–Sun @ 05:00 CT)
router.post('/themes/:id/schedule', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { week_start } = req.body; // expected YYYY-MM-DD (Monday CT)

    if (!week_start) return res.status(400).json({ error: 'week_start required' });

    const base = new Date(week_start + 'T05:00:00');
    if (isNaN(base.getTime())) return res.status(400).json({ error: 'invalid week_start' });

    const updates: Promise<any>[] = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(base.getTime());
      dt.setDate(base.getDate() + i);
      updates.push(
        db('meditations')
          .where({ theme_id: id, day_number: i + 1 })
          .update({ scheduled_publish_at: dt })
      );
    }
    await Promise.all(updates);

    res.json({ success: true });
  } catch (error) {
    logger.error('Schedule week error:', error);
    res.status(500).json({ error: 'Failed to schedule week' });
  }
});

// Users management
router.get('/users', async (req, res) => {
  try {
    const db = getDb();
    const users = await db('users')
      .select('*')
      .orderBy('created_at', 'desc');

    res.render('admin/users', {
      user: req.user,
      users,
    });
  } catch (error) {
    logger.error('Users list error:', error);
    res.status(500).render('error', { message: 'Failed to load users' });
  }
});

// Update user role
router.put('/users/:id/role', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { role } = req.body;

    if (!['listener', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    await db('users')
      .where({ id })
      .update({ role });

    res.json({ success: true });
  } catch (error) {
    logger.error('User role update error:', error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// Meditation detail (admin)
router.get('/meditations/:id', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const meditation = await db('meditations').where({ id }).first();
    if (!meditation) return res.status(404).render('error', { message: 'Meditation not found' });
    const theme = await db('themes').where({ id: meditation.theme_id }).first();

    res.render('admin/meditation_detail', { user: req.user, meditation, theme });
  } catch (error) {
    logger.error('Meditation detail error:', error);
    res.status(500).render('error', { message: 'Failed to load meditation' });
  }
});

// Update meditation (title/script)
router.put('/meditations/:id', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { title, script } = req.body;
    const [row] = await db('meditations').where({ id }).update({ title, script, updated_at: new Date() }).returning('*');
    res.json(row);
  } catch (error) {
    logger.error('Meditation update error:', error);
    res.status(500).json({ error: 'Failed to update meditation' });
  }
});

// Synthesize narration (enqueue job)
router.post('/meditations/:id/tts', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    await db('publish_jobs').insert({
      meditation_id: id,
      type: 'audio_generation',
      status: 'pending',
      config: { kind: 'tts', voice_profile_id: req.body?.voice_profile_id || null },
      started_at: null,
      completed_at: null,
    });
    res.json({ success: true });
  } catch (error) {
    logger.error('TTS enqueue error:', error);
    res.status(500).json({ error: 'Failed to enqueue TTS' });
  }
});

// Generate music (enqueue job)
router.post('/meditations/:id/music/generate', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { style = 'ambient', intro_len_s = 12, outro_len_s = 12 } = req.body || {};
    await db('publish_jobs').insert({
      meditation_id: id,
      type: 'audio_generation',
      status: 'pending',
      config: { kind: 'music', style, intro_len_s, outro_len_s },
      started_at: null,
      completed_at: null,
    });
    res.json({ success: true });
  } catch (error) {
    logger.error('Music enqueue error:', error);
    res.status(500).json({ error: 'Failed to enqueue music' });
  }
});

// Mix (enqueue job)
router.post('/meditations/:id/mix', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { duck_db = -8, lufs_target = -16 } = req.body || {};
    await db('publish_jobs').insert({
      meditation_id: id,
      type: 'audio_mixing',
      status: 'pending',
      config: { duck_db, lufs_target },
      started_at: null,
      completed_at: null,
    });
    res.json({ success: true });
  } catch (error) {
    logger.error('Mix enqueue error:', error);
    res.status(500).json({ error: 'Failed to enqueue mix' });
  }
});

// Approve track
router.post('/meditations/:id/approve', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    await db('meditations').where({ id }).update({ status: 'ready' });
    await db('reviews').insert({ meditation_id: id, reviewer_id: req.user.id, review_type: 'audio_review', decision: 'approved', notes: null, metadata: {} });
    res.json({ success: true });
  } catch (error) {
    logger.error('Track approve error:', error);
    res.status(500).json({ error: 'Failed to approve track' });
  }
});

// Reject track
router.post('/meditations/:id/reject', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { reason_code = 'script_rewrite', notes = null } = req.body || {};
    await db('reviews').insert({ meditation_id: id, reviewer_id: req.user.id, review_type: 'audio_review', decision: 'rejected', notes, metadata: { reason_code } });
    res.json({ success: true });
  } catch (error) {
    logger.error('Track reject error:', error);
    res.status(500).json({ error: 'Failed to reject track' });
  }
});

// Customer usage & billing dashboard
router.get('/billing', async (req, res) => {
  try {
    // Mock data combining Metronome (token usage) and Stripe (billing) sources
    const topClients = [
      { name: 'Acme Corp',        tokens: 4_820_000, spend: 9_640 },
      { name: 'Globex Inc',       tokens: 3_150_000, spend: 6_300 },
      { name: 'Initech LLC',      tokens: 2_430_000, spend: 4_860 },
      { name: 'Umbrella Co',      tokens: 1_980_000, spend: 3_960 },
      { name: 'Hooli Labs',       tokens: 1_540_000, spend: 3_080 },
      { name: 'Pied Piper',       tokens: 1_210_000, spend: 2_420 },
      { name: 'Dunder Mifflin',   tokens:   890_000, spend: 1_780 },
      { name: 'Vandelay Ind.',    tokens:   650_000, spend: 1_300 },
    ];

    const timeSeriesLabels = ['Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
    const usageSeries  = [6.2, 7.8, 9.1, 11.4, 13.0, 15.3, 16.7]; // millions of tokens
    const revenueSeries = [12.4, 15.6, 18.2, 22.8, 26.0, 30.6, 33.4]; // thousands USD

    const segments = [
      { label: 'Enterprise', avgTokens: 3_200_000 },
      { label: 'Mid-Market', avgTokens: 1_400_000 },
      { label: 'Startup',    avgTokens:   540_000  },
      { label: 'Trial',      avgTokens:    85_000  },
    ];

    res.render('admin/billing_dashboard', {
      user: req.user,
      topClients,
      timeSeriesLabels: JSON.stringify(timeSeriesLabels),
      usageSeries: JSON.stringify(usageSeries),
      revenueSeries: JSON.stringify(revenueSeries),
      segments: JSON.stringify(segments),
    });
  } catch (error) {
    logger.error('Billing dashboard error:', error);
    res.status(500).render('error', { message: 'Failed to load billing dashboard' });
  }
});

// Approval endpoints
router.post('/themes/:id/review', approvalController.reviewTheme);
router.post('/meditations/:id/review-script', approvalController.reviewScript);
router.post('/meditations/:id/review-audio', approvalController.reviewAudio);
router.post('/themes/:id/approve-week', approvalController.approveWeek);
router.get('/approvals/pending', approvalController.getPendingApprovals);
router.get('/approvals/history', approvalController.getApprovalHistory);

export default router;
