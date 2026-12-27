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
  const token =
    (header.startsWith('Bearer ') ? header.slice(7).trim() : null) ||
    sanitizeAccessToken(req.query?.access_token || req.query?.token);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  function sanitizeAccessToken(value) {
    if (typeof value !== 'string') return null;
    return value.trim().slice(0, 4096) || null;
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    const user = db
      .prepare(
        'SELECT id, full_name, email, mobile, role, status, is_verified, is_active, token_version FROM users WHERE id = ?'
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
        'SELECT id, full_name, email, mobile, role, status, is_verified, is_active, token_version FROM users WHERE id = ?'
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

export function requireHubScope(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const requestedHubId =
    req.params.hubId ??
    req.params.hub_id ??
    req.body?.hubId ??
    req.body?.hub_id ??
    req.query?.hubId ??
    req.query?.hub_id ??
    null;

  if (!req.hub?.id) {
    return res.status(403).json({ error: 'No active Central Hub is assigned to this account.' });
  }

  if (requestedHubId != null) {
    const requestedHub = db
      .prepare(
        `SELECT id FROM central_hubs
         WHERE id = ? OR code = ? OR name = ?
         LIMIT 1`
      )
      .get(requestedHubId, String(requestedHubId).toUpperCase(), requestedHubId);
    if (!requestedHub || String(requestedHub.id) !== String(req.hub.id)) {
      return res.status(403).json({ error: 'Access denied. Resource is outside your assigned hub.' });
    }
  }

  req.hubScopeId = req.hub.id;
  next();
}

export function requireHubManager(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.user.role !== 'hub_manager') {
    return res.status(403).json({ error: 'Access denied. Required role: hub_manager.' });
  }
  if (req.user.status !== 'active') {
    return res.status(403).json({ error: 'Hub manager account is pending approval or suspended.' });
  }

  const assignment = db
    .prepare(
      `SELECT hm.hub_id, h.name AS hub_name, h.code AS hub_code
       FROM hub_managers hm JOIN central_hubs h ON h.id = hm.hub_id
       WHERE hm.user_id = ? AND h.is_active = 1`
    )
    .get(req.user.id);
  if (!assignment) {
    return res.status(403).json({ error: 'No active Central Hub is assigned to this manager.' });
  }

  req.hub = { id: assignment.hub_id, code: assignment.hub_code, name: assignment.hub_name };
  next();
}
