import { Router } from 'express';
import { getDb } from '../services/database';
import { logger } from '../utils/logger';

const router = Router();

// Home page - current week
router.get('/', async (req, res) => {
  try {
    const db = getDb();
    
    // Get current week's theme and meditations
    const today = new Date();
    const currentWeekStart = new Date(today);
    currentWeekStart.setDate(today.getDate() - today.getDay() + 1); // Monday
    currentWeekStart.setHours(0, 0, 0, 0);

    const theme = await db('themes')
      .where('week_start_date', '<=', today)
      .where('status', 'published')
      .orderBy('week_start_date', 'desc')
      .first();

    let meditations: any[] = [];
    if (theme) {
      meditations = await db('meditations')
        .where({ theme_id: theme.id })
        .where('published_at', '<=', today)
        .orderBy('day_number', 'asc');
    }

    res.render('public/index', {
      user: req.user,
      theme,
      meditations,
      currentDay: today.getDay() || 7, // Sunday = 7
    });
  } catch (error) {
    logger.error('Home page error:', error);
    res.status(500).render('error', { message: 'Failed to load page' });
  }
});

// Theme detail page
router.get('/theme/:id', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const theme = await db('themes')
      .where({ id, status: 'published' })
      .first();

    if (!theme) {
      return res.status(404).render('error', { message: 'Theme not found' });
    }

    const meditations = await db('meditations')
      .where({ theme_id: id })
      .where('published_at', '<=', new Date())
      .orderBy('day_number', 'asc');

    res.render('public/theme', {
      user: req.user,
      theme,
      meditations,
    });
  } catch (error) {
    logger.error('Theme detail error:', error);
    res.status(500).render('error', { message: 'Failed to load theme' });
  }
});

// Meditation player page
router.get('/meditation/:id', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const meditation = await db('meditations')
      .where({ id })
      .where('published_at', '<=', new Date())
      .first();

    if (!meditation) {
      return res.status(404).render('error', { message: 'Meditation not found' });
    }

    const theme = await db('themes')
      .where({ id: meditation.theme_id })
      .first();

    // Track playback event if user is logged in
    if (req.user) {
      await db('playback_events').insert({
        user_id: req.user.id,
        meditation_id: id,
        event_type: 'play',
        ip_address: req.ip,
        user_agent: req.get('user-agent'),
      });
    }

    res.render('public/player', {
      user: req.user,
      meditation,
      theme,
    });
  } catch (error) {
    logger.error('Player page error:', error);
    res.status(500).render('error', { message: 'Failed to load meditation' });
  }
});

// Transcript page
router.get('/meditations/:id/transcript', async (req, res) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const meditation = await db('meditations')
      .where({ id })
      .whereNotNull('transcript')
      .first();

    if (!meditation) {
      return res.status(404).render('error', { message: 'Transcript not found' });
    }

    res.render('public/transcript', {
      user: req.user,
      meditation,
    });
  } catch (error) {
    logger.error('Transcript page error:', error);
    res.status(500).render('error', { message: 'Failed to load transcript' });
  }
});

// Archive page
router.get('/archive', async (req, res) => {
  try {
    const db = getDb();
    
    const themes = await db('themes')
      .where('status', 'published')
      .orderBy('week_start_date', 'desc')
      .limit(52); // Last year

    res.render('public/archive', {
      user: req.user,
      themes,
    });
  } catch (error) {
    logger.error('Archive page error:', error);
    res.status(500).render('error', { message: 'Failed to load archive' });
  }
});

export default router;
