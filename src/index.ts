import express from 'express';
import session from 'express-session';
import passport from 'passport';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import path from 'path';
import dotenv from 'dotenv';

import { initializeDatabase } from './services/database';
import { initializeAuth } from './services/auth';
import { logger } from './utils/logger';
import { errorHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';

// Routes
import authRoutes from './routes/auth';
import adminRoutes from './routes/admin';
import publicRoutes from './routes/public';
import apiRoutes from './routes/api';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 8080;

// Initialize database (can be skipped in preview)
if (process.env.SKIP_DB !== '1') {
  initializeDatabase().catch((err) => {
    logger.error('Failed to initialize database:', err);
    process.exit(1);
  });
} else {
  logger.warn('SKIP_DB=1 set — skipping database initialization (preview mode)');
}

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https:"],
      mediaSrc: ["'self'", "https://storage.googleapis.com"],
    },
  },
}));

app.use(cors({
  origin: process.env.NODE_ENV === 'production' 
    ? process.env.ALLOWED_ORIGINS?.split(',') 
    : true,
  credentials: true,
}));

// Basic middleware
app.use(compression());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(requestLogger);

// Session configuration
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
}));

// Passport middleware
app.use(passport.initialize());
app.use(passport.session());
initializeAuth();

// View engine setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Static files
app.use(express.static(path.join(__dirname, '..', 'public')));

// Routes
app.use('/auth', authRoutes);
app.use('/admin', adminRoutes);
app.use('/api', apiRoutes);
app.use('/', publicRoutes);

// Optional preview routes to view UI without DB
if (process.env.ENABLE_PREVIEW === '1') {
  app.get('/preview/home', (_req, res) => {
    const mockTheme = { id: 't1', title: 'Resting Into Clarity', description: 'A week of grounded presence and gentle intention.' };
    const mockMeds = Array.from({ length: 7 }, (_, i) => ({ id: `m${i+1}`, day_number: i+1, title: `Day ${i+1} — Soft Focus`, duration_seconds: 12*60 }));
    const today = new Date();
    res.render('public/index-simple', { user: null, theme: mockTheme, meditations: mockMeds.slice(0, today.getDay() || 7), currentDay: today.getDay() || 7 });
  });
  app.get('/preview/theme', (_req, res) => {
    const mockTheme = { id: 't1', title: 'Resting Into Clarity', description: 'A week of grounded presence and gentle intention.' };
    const mockMeds = Array.from({ length: 7 }, (_, i) => ({ id: `m${i+1}`, day_number: i+1, title: `Day ${i+1} — Soft Focus`, duration_seconds: 12*60 }));
    res.render('public/theme', { user: null, theme: mockTheme, meditations: mockMeds });
  });
  app.get('/preview/player', (_req, res) => {
    const mockTheme = { id: 't1', title: 'Resting Into Clarity' };
    const mockMed = { id: 'm1', title: 'Soft Focus — Arriving', duration_seconds: 12*60, hls_url: '', audio_url: '' } as any;
    res.render('public/player', { user: null, meditation: mockMed, theme: mockTheme });
  });
  app.get('/preview/transcript', (_req, res) => {
    const mockMed = { id: 'm1', title: 'Soft Focus — Arriving', transcript: 'Welcome.\nFind a comfortable position.\nBreathe in, breathe out…' } as any;
    res.render('public/transcript', { user: null, meditation: mockMed });
  });
}

// Error handling
app.use(errorHandler);

// Health check endpoint
app.get('/health', (_req, res) => {
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV,
  });
});

// Start server
app.listen(PORT, () => {
  logger.info(`Server running on port ${PORT} in ${process.env.NODE_ENV} mode`);
});
