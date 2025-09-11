import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { getDb } from './database';
import { logger } from '../utils/logger';

// interface User {
//   id: string;
//   email: string;
//   google_id?: string;
//   name?: string;
//   avatar_url?: string;
//   role: 'listener' | 'admin';
// }

export function initializeAuth(): void {
  const adminEmails = process.env.ADMIN_EMAILS?.split(',').map(e => e.trim()) || [];
  
  const clientID = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  
  // Only initialize Google OAuth if credentials are provided and not placeholders
  if (clientID && clientSecret && clientID !== 'placeholder-client-id') {
    passport.use(
      new GoogleStrategy(
        {
          clientID,
          clientSecret,
          callbackURL: process.env.GOOGLE_CALLBACK_URL || '/auth/google/callback',
        },
      async (_accessToken, _refreshToken, profile, done) => {
        try {
          const db = getDb();
          const email = profile.emails?.[0]?.value;

          if (!email) {
            return done(new Error('No email found in Google profile'));
          }

          // Check if user exists
          let user = await db('users')
            .where({ google_id: profile.id })
            .orWhere({ email })
            .first();

          if (!user) {
            // Create new user
            const role = adminEmails.includes(email) ? 'admin' : 'listener';
            
            [user] = await db('users')
              .insert({
                email,
                google_id: profile.id,
                name: profile.displayName,
                avatar_url: profile.photos?.[0]?.value,
                role,
                last_login_at: new Date(),
              })
              .returning('*');

            logger.info(`New user created: ${email} with role: ${role}`);
          } else {
            // Update last login
            await db('users')
              .where({ id: user.id })
              .update({
                last_login_at: new Date(),
                google_id: user.google_id || profile.id,
                name: user.name || profile.displayName,
                avatar_url: user.avatar_url || profile.photos?.[0]?.value,
              });
          }

          return done(null, user);
        } catch (error) {
          logger.error('Authentication error:', error);
          return done(error as Error);
        }
      }
    )
  );
  } else {
    logger.warn('Google OAuth not configured - authentication disabled');
  }

  passport.serializeUser((user: any, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id: string, done) => {
    try {
      const db = getDb();
      const user = await db('users').where({ id }).first();
      done(null, user);
    } catch (error) {
      done(error);
    }
  });
}

export function ensureAuthenticated(req: any, res: any, next: any): void {
  if (req.isAuthenticated()) {
    return next();
  }
  res.redirect('/auth/google');
}

export function ensureAdmin(req: any, res: any, next: any): void {
  if (req.isAuthenticated() && req.user?.role === 'admin') {
    return next();
  }
  res.status(403).json({ error: 'Admin access required' });
}