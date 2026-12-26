import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../config/db.js';

export function signAuthToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      tv: user.token_version || 1,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

export function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    const user = db
      .prepare(
        'SELECT id, full_name, email, mobile, role, is_verified, is_active, token_version FROM users WHERE id = ?'
      )
      .get(decoded.sub);

    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Account not found or deactivated.' });
    }
    if (!user.is_verified) {
      return res.status(403).json({ error: 'Account email is not verified yet.' });
    }
    if (decoded.tv !== user.token_version) {
      return res.status(401).json({ error: 'Session expired or logged out. Please sign in again.' });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

export function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    const user = db
      .prepare(
        'SELECT id, full_name, email, mobile, role, is_verified, is_active, token_version FROM users WHERE id = ?'
      )
      .get(decoded.sub);
    if (user && user.is_active && user.is_verified && decoded.tv === user.token_version) {
      req.user = user;
    }
  } catch {
    // Ignore invalid optional token
  }
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied. Required role: ${roles.join(' or ')}.`,
      });
    }
    next();
  };
}
