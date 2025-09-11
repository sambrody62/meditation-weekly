import { Router } from 'express';
import { getDb } from '../services/database';
import { ensureAuthenticated } from '../services/auth';
import { logger } from '../utils/logger';

const router = Router();

// Track playback events
router.post('/playback/event', ensureAuthenticated, async (req, res) => {
  try {
    const db = getDb();
    const { meditation_id, event_type, position_seconds, metadata } = req.body;

    await db('playback_events').insert({
      user_id: req.user.id,
      meditation_id,
      event_type,
      position_seconds,
      metadata,
      ip_address: req.ip,
      user_agent: req.get('user-agent'),
    });

    res.json({ success: true });
  } catch (error) {
    logger.error('Playback event error:', error);
    res.status(500).json({ error: 'Failed to track event' });
  }
});

// Get user's playback history
router.get('/playback/history', ensureAuthenticated, async (req, res) => {
  try {
    const db = getDb();
    
    const history = await db('playback_events')
      .select('playback_events.*', 'meditations.title', 'meditations.duration_seconds')
      .join('meditations', 'playback_events.meditation_id', 'meditations.id')
      .where({ 'playback_events.user_id': req.user.id })
      .orderBy('playback_events.created_at', 'desc')
      .limit(50);

    res.json(history);
  } catch (error) {
    logger.error('Playback history error:', error);
    res.status(500).json({ error: 'Failed to get history' });
  }
});

// Get current week's meditations
router.get('/meditations/current-week', async (req, res) => {
  try {
    const db = getDb();
    
    const today = new Date();
    const currentWeekStart = new Date(today);
    currentWeekStart.setDate(today.getDate() - today.getDay() + 1);
    currentWeekStart.setHours(0, 0, 0, 0);

    const theme = await db('themes')
      .where('week_start_date', '<=', today)
      .where('status', 'published')
      .orderBy('week_start_date', 'desc')
      .first();

    if (!theme) {
      return res.json({ theme: null, meditations: [] });
    }

    const meditations = await db('meditations')
      .where({ theme_id: theme.id })
      .where('published_at', '<=', today)
      .orderBy('day_number', 'asc');

    res.json({ theme, meditations });
  } catch (error) {
    logger.error('Current week API error:', error);
    res.status(500).json({ error: 'Failed to get current week' });
  }
});

// Get meditation details
router.get('/meditations/:id', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const meditation = await db('meditations')
      .where({ id })
      .where('published_at', '<=', new Date())
      .first();

    if (!meditation) {
      return res.status(404).json({ error: 'Meditation not found' });
    }

    res.json(meditation);
  } catch (error) {
    logger.error('Meditation API error:', error);
    res.status(500).json({ error: 'Failed to get meditation' });
  }
});

// Health check for monitoring
router.get('/health', async (req, res) => {
  try {
    const db = getDb();
    await db.raw('SELECT 1');
    
    res.json({
      status: 'healthy',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Health check failed:', error);
    res.status(503).json({
      status: 'unhealthy',
      database: 'disconnected',
      timestamp: new Date().toISOString(),
    });
  }
});

export default router;