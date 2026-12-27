import express from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../config/db.js';
import { env } from '../config/env.js';
import { authenticate, signAuthToken } from '../middleware/auth.js';
import { authLimiter, otpLimiter } from '../middleware/rateLimiter.js';
import { isStrongPassword, isValidEmail, isValidMobile, sanitizeText } from '../middleware/validate.js';
import { issueOtp, verifyOtpCode } from '../services/otpService.js';
import { logAudit } from '../services/settingsService.js';

const router = express.Router();

function sanitizeUser(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    mobile: user.mobile,
    role: user.role,
    status: user.status,
    is_verified: Boolean(user.is_verified),
    created_at: user.created_at,
  };
}

router.get('/hubs', (_req, res) => {
  const hubs = db
    .prepare('SELECT id, name, city FROM central_hubs WHERE is_active = 1 ORDER BY name ASC')
    .all();
  res.json({ hubs });
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const role = req.body.role === 'manager' ? 'hub_manager' : req.body.role === 'customer' ? 'customer' : null;
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    if (!role || !isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Role, email, and password are required.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || user.role !== role) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'This account is inactive.' });
    }
    if (role === 'hub_manager' && user.status !== 'active') {
      return res.status(403).json({ error: 'Hub manager account is pending approval or suspended.' });
    }
    if (!user.is_verified) {
      return res.status(403).json({ error: 'This account is not verified yet.' });
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (role === 'customer') {
      return res.json({
        message: 'Signed in successfully.',
        token: signAuthToken(user),
        user: sanitizeUser(user),
      });
    }

    const assignment = db
      .prepare(
        `SELECT hm.hub_id FROM hub_managers hm
         JOIN central_hubs h ON h.id = hm.hub_id
         WHERE hm.user_id = ? AND h.is_active = 1`
      )
      .get(user.id);
    if (!assignment) {
      return res.status(403).json({ error: 'No active Central Hub is assigned to this manager.' });
    }
    const otpMeta = await issueOtp({ email, purpose: 'admin_signin', fullName: user.full_name });
    return res.json({
      message: 'Password verified. Enter the 6-digit OTP sent to your email.',
      requiresOtp: true,
      purpose: 'admin_signin',
      email,
      role: 'hub_manager',
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const role = req.body.role === 'manager' ? 'hub_manager' : req.body.role === 'customer' ? 'customer' : null;
    const fullName = sanitizeText(req.body.fullName, 100);
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const mobile = sanitizeText(req.body.mobile, 15);
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');
    if (!role || fullName.length < 2 || !isValidEmail(email) || !isStrongPassword(password) || password !== confirmPassword) {
      return res.status(400).json({ error: 'Valid account details and matching passwords are required.' });
    }
    if (role === 'customer' && !isValidMobile(mobile)) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
    }
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    let hubId = null;
    if (role === 'hub_manager') {
      const inviteCode = sanitizeText(req.body.inviteCode, 80);
      hubId = Number(req.body.hubId);
      if (!Number.isInteger(hubId) || !db.prepare('SELECT 1 FROM central_hubs WHERE id = ? AND is_active = 1').get(hubId)) {
        return res.status(400).json({ error: 'A valid active Central Hub is required.' });
      }
      if (!inviteCode) {
        return res.status(403).json({ error: 'Hub manager invite code is required.' });
      }
      const candidates = db
        .prepare(
          `SELECT * FROM hub_invites
           WHERE hub_id = ? AND uses_remaining > 0
             AND expires_at > datetime('now')`
        )
        .all(hubId);
      let matchedInvite = null;
      for (const candidate of candidates) {
        if (await bcrypt.compare(inviteCode, candidate.code_hash)) {
          matchedInvite = candidate;
          break;
        }
      }
      if (!matchedInvite) {
        return res.status(403).json({ error: 'Invalid, expired, or already-used hub manager invite code.' });
      }
    }

    const hash = await bcrypt.hash(password, 10);
    const result = db
      .prepare(
        `INSERT INTO users (full_name, email, mobile, password_hash, role, status, is_verified, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 0, 1)`
      )
      .run(fullName, email, mobile || '9999999999', hash, role, role === 'hub_manager' ? 'pending_approval' : 'active');
    const userId = Number(result.lastInsertRowid);
    if (role === 'hub_manager') {
      db.prepare('INSERT INTO hub_managers (user_id, hub_id) VALUES (?, ?)').run(userId, hubId);
      const inviteCode = sanitizeText(req.body.inviteCode, 80);
      const candidates = db
        .prepare(
          `SELECT * FROM hub_invites
           WHERE hub_id = ? AND uses_remaining > 0 AND expires_at > datetime('now')`
        )
        .all(hubId);
      for (const candidate of candidates) {
        if (await bcrypt.compare(inviteCode, candidate.code_hash)) {
          db.prepare(
            `UPDATE hub_invites
             SET uses_remaining = uses_remaining - 1, used_by = ?, used_at = datetime('now')
             WHERE id = ?`
          ).run(userId, candidate.id);
          break;
        }
      }
    }
    const otpMeta = await issueOtp({ email, purpose: 'signup', fullName });
    return res.status(201).json({
      message:
        role === 'hub_manager'
          ? 'Manager account created and pending approval. Enter the verification OTP sent to your email.'
          : 'Account created. Enter the verification OTP sent to your email.',
      requiresOtp: true,
      purpose: 'signup',
      email,
      role,
      status: role === 'hub_manager' ? 'pending_approval' : 'active',
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-otp', authLimiter, async (req, res, next) => {
  try {
    const role = req.body.role === 'manager' ? 'hub_manager' : req.body.role === 'customer' ? 'customer' : null;
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();
    const purpose = req.body.purpose === 'admin_signin' ? 'admin_signin' : 'signup';
    if (!role || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Role and email are required.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || user.role !== role) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'This account is inactive.' });
    }
    if (role === 'hub_manager') {
      if (user.status !== 'active') {
        return res.status(403).json({ error: 'Hub manager account is pending approval or suspended.' });
      }
      const assignment = db
        .prepare(
          `SELECT 1 FROM hub_managers hm JOIN central_hubs h ON h.id = hm.hub_id
           WHERE hm.user_id = ? AND h.is_active = 1`
        )
        .get(user.id);
      if (!assignment) {
        return res.status(403).json({ error: 'No active Central Hub is assigned to this manager.' });
      }
    }

    await verifyOtpCode({ email, purpose, otp });
    if (purpose === 'signup') {
      db.prepare(`UPDATE users SET is_verified = 1, updated_at = datetime('now') WHERE id = ?`).run(user.id);
    }
    const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!updatedUser.is_verified) {
      return res.status(403).json({ error: 'Account verification is required.' });
    }
    return res.json({
      message: 'Signed in successfully.',
      token: signAuthToken(updatedUser),
      user: sanitizeUser(updatedUser),
    });
  } catch (err) {
    next(err);
  }
});

// Customer Sign-Up (validate + create/update unverified account + send Brevo OTP)
router.post('/customer/signup', authLimiter, async (req, res, next) => {
  try {
    const fullName = sanitizeText(req.body.fullName, 100);
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const mobile = sanitizeText(req.body.mobile, 15);
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!fullName || fullName.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!isValidMobile(mobile)) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Password and confirm password do not match.' });
    }

    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (existing) {
      if (existing.role === 'admin' || existing.is_verified) {
        return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      }
      const duplicateMobile = db
        .prepare('SELECT id FROM users WHERE mobile = ? AND is_verified = 1 AND id != ?')
        .get(mobile, existing.id);
      if (duplicateMobile) {
        return res.status(409).json({ error: 'This mobile number is already registered to another account.' });
      }
      const hash = await bcrypt.hash(password, 10);
      db.prepare(
        `UPDATE users SET full_name = ?, mobile = ?, password_hash = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(fullName, mobile, hash, existing.id);
    } else {
      const duplicateMobile = db.prepare('SELECT id FROM users WHERE mobile = ? AND is_verified = 1').get(mobile);
      if (duplicateMobile) {
        return res.status(409).json({ error: 'This mobile number is already registered to another account.' });
      }
      const hash = await bcrypt.hash(password, 10);
      db.prepare(
        `INSERT INTO users (full_name, email, mobile, password_hash, role, is_verified, is_active)
         VALUES (?, ?, ?, ?, 'customer', 0, 1)`
      ).run(fullName, email, mobile, hash);
    }

    const otpMeta = await issueOtp({ email, purpose: 'signup', fullName });
    res.status(201).json({
      message: 'A 6-digit verification OTP has been sent to your email address.',
      email,
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

// Customer Sign-Up OTP Verification
router.post('/customer/verify-signup-otp', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Valid email is required.' });
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'customer'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'Customer account not found.' });
    }

    await verifyOtpCode({ email, purpose: 'signup', otp });

    db.prepare(`UPDATE users SET is_verified = 1, updated_at = datetime('now') WHERE id = ?`).run(user.id);
    const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const token = signAuthToken(updatedUser);

    res.json({
      message: 'Account verified and activated successfully.',
      token,
      user: sanitizeUser(updatedUser),
    });
  } catch (err) {
    next(err);
  }
});

// Customer Resend OTP
router.post('/customer/resend-otp', otpLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const purpose = req.body.purpose;
    if (!['signup', 'signin', 'password_reset'].includes(purpose)) {
      return res.status(400).json({ error: 'Invalid OTP purpose.' });
    }
    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'customer'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'Customer account not found.' });
    }
    const otpMeta = await issueOtp({ email, purpose, fullName: user.full_name });
    res.json({ message: 'A fresh 6-digit OTP has been sent to your email.', ...otpMeta });
  } catch (err) {
    next(err);
  }
});

// Customer Sign-In (Password -> Brevo OTP)
router.post('/customer/signin', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email);
    if (!user || user.role !== 'customer') {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
    }

    const validPass = await bcrypt.compare(password, user.password_hash);
    if (!validPass) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (!user.is_verified) {
      const otpMeta = await issueOtp({ email, purpose: 'signup', fullName: user.full_name });
      return res.status(403).json({
        error: 'Your account is not verified yet. We sent an activation OTP to your email.',
        requiresVerification: true,
        purpose: 'signup',
        email,
        ...otpMeta,
      });
    }

    const otpMeta = await issueOtp({ email, purpose: 'signin', fullName: user.full_name });
    res.json({
      message: 'Password verified. Enter the 6-digit OTP sent to your email to continue.',
      requiresOtp: true,
      email,
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

// Customer Sign-In OTP Verification
router.post('/customer/verify-signin-otp', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();

    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'customer'`).get(email);
    if (!user || !user.is_verified) {
      return res.status(401).json({ error: 'Customer account not found or unverified.' });
    }

    await verifyOtpCode({ email, purpose: 'signin', otp });

    const token = signAuthToken(user);
    res.json({
      message: 'Signed in successfully.',
      token,
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

// Customer Forgot Password -> Send OTP
router.post('/customer/forgot-password', otpLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'customer'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'No customer account found with this email.' });
    }

    const otpMeta = await issueOtp({ email, purpose: 'password_reset', fullName: user.full_name });
    res.json({
      message: 'Password reset OTP sent to your registered email.',
      email,
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

// Customer Reset Password
router.post('/customer/reset-password', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.newPassword || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'customer'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'Customer account not found.' });
    }

    await verifyOtpCode({ email, purpose: 'password_reset', otp });
    const hash = await bcrypt.hash(newPassword, 10);
    db.prepare(
      `UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now') WHERE id = ?`
    ).run(hash, user.id);

    res.json({ message: 'Password reset successfully. Please sign in with your new password.' });
  } catch (err) {
    next(err);
  }
});

// Admin Login (Password -> Brevo OTP)
router.post('/admin/login', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Administrator email and password are required.' });
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email);
    if (!user || user.role !== 'admin') {
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'Administrator account is disabled.' });
    }

    const validPass = await bcrypt.compare(password, user.password_hash);
    if (!validPass) {
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }

    const otpMeta = await issueOtp({ email, purpose: 'admin_signin', fullName: user.full_name });
    res.json({
      message: 'Credentials verified. Enter the 6-digit security OTP sent to your email.',
      requiresOtp: true,
      email,
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

// Admin Verify OTP
router.post('/admin/verify-otp', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();

    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'admin'`).get(email);
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Administrator account not found.' });
    }

    await verifyOtpCode({ email, purpose: 'admin_signin', otp });

    db.prepare(`UPDATE admins SET last_login_at = datetime('now') WHERE user_id = ?`).run(user.id);
    logAudit({
      actor: user,
      action: 'ADMIN_LOGIN',
      targetType: 'admin',
      targetId: user.id,
      details: 'Administrator authenticated via password + Brevo OTP',
    });

    const token = signAuthToken(user);
    res.json({
      message: 'Administrator signed in successfully.',
      token,
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/resend-otp', otpLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const purpose = req.body.purpose === 'password_reset' ? 'password_reset' : 'admin_signin';
    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'admin'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'Administrator account not found.' });
    }
    const otpMeta = await issueOtp({ email, purpose, fullName: user.full_name });
    res.json({ message: 'Fresh admin security OTP sent to your email.', ...otpMeta });
  } catch (err) {
    next(err);
  }
});

// Admin Forgot Password -> Send OTP
router.post('/admin/forgot-password', otpLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid administrator email address.' });
    }
    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'admin'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'No administrator account found with this email.' });
    }

    const otpMeta = await issueOtp({ email, purpose: 'password_reset', fullName: user.full_name });
    res.json({
      message: 'Password reset OTP sent to your administrator email.',
      email,
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

// Admin Reset Password
router.post('/admin/reset-password', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.newPassword || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'admin'`).get(email);
    if (!user) {
      return res.status(404).json({ error: 'Administrator account not found.' });
    }

    await verifyOtpCode({ email, purpose: 'password_reset', otp });
    const hash = await bcrypt.hash(newPassword, 10);
    db.prepare(
      `UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now') WHERE id = ?`
    ).run(hash, user.id);

    logAudit({
      actor: user,
      action: 'ADMIN_PASSWORD_RESET',
      targetType: 'admin',
      targetId: user.id,
      details: 'Administrator password reset via OTP',
    });

    res.json({ message: 'Administrator password reset successfully. Please sign in.' });
  } catch (err) {
    next(err);
  }
});

router.post('/hub-manager/login', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Hub manager email and password are required.' });
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'hub_manager'`).get(email);
    if (!user || !user.is_active || !user.is_verified) {
      return res.status(401).json({ error: 'Invalid hub manager credentials.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Hub manager account is pending approval or suspended.' });
    }
    const assignment = db
      .prepare(
        `SELECT hm.hub_id
         FROM hub_managers hm
         JOIN central_hubs h ON h.id = hm.hub_id
         WHERE hm.user_id = ? AND h.is_active = 1`
      )
      .get(user.id);
    if (!assignment) {
      return res.status(403).json({ error: 'No active Central Hub is assigned to this manager.' });
    }

    if (!user.password_hash) {
      return res.status(401).json({ error: 'Invalid hub manager credentials.' });
    }
    const validPass = await bcrypt.compare(password, user.password_hash);
    if (!validPass) {
      return res.status(401).json({ error: 'Invalid hub manager credentials.' });
    }

    if (env.nodeEnv !== 'production' && email.endsWith('@foodexpress.local')) {
      logAudit({
        actor: user,
        action: 'HUB_MANAGER_LOGIN',
        targetType: 'hub_manager',
        targetId: user.id,
        details: 'Hub manager authenticated via development password bypass',
      });
      return res.json({
        message: 'Hub manager signed in successfully (development mode).',
        token: signAuthToken(user),
        user: sanitizeUser(user),
      });
    }

    const otpMeta = await issueOtp({ email, purpose: 'admin_signin', fullName: user.full_name });
    res.json({
      message: 'Credentials verified. Enter the security OTP sent to your email.',
      requiresOtp: true,
      email,
      ...otpMeta,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/hub-manager/verify-otp', authLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const otp = String(req.body.otp || '').trim();
    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'hub_manager'`).get(email);
    const assignment = user
      ? db
          .prepare(
            `SELECT 1
             FROM hub_managers hm
             JOIN central_hubs h ON h.id = hm.hub_id
             WHERE hm.user_id = ? AND h.is_active = 1`
          )
          .get(user.id)
      : null;
    if (!user || !user.is_active || !user.is_verified || !assignment) {
      return res.status(401).json({ error: 'Hub manager account not found or inactive.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Hub manager account is pending approval or suspended.' });
    }

    await verifyOtpCode({ email, purpose: 'admin_signin', otp });
    logAudit({
      actor: user,
      action: 'HUB_MANAGER_LOGIN',
      targetType: 'hub_manager',
      targetId: user.id,
      details: 'Hub manager authenticated via password + Brevo OTP',
    });
    res.json({
      message: 'Hub manager signed in successfully.',
      token: signAuthToken(user),
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/hub-manager/resend-otp', otpLimiter, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const user = db.prepare(`SELECT * FROM users WHERE email = ? AND role = 'hub_manager'`).get(email);
    const assignment = user
      ? db
          .prepare(
            `SELECT 1 FROM hub_managers hm
             JOIN central_hubs h ON h.id = hm.hub_id
             WHERE hm.user_id = ? AND h.is_active = 1`
          )
          .get(user.id)
      : null;
    if (!user || !user.is_active || !user.is_verified || !assignment) {
      return res.status(404).json({ error: 'Hub manager account not found.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Hub manager account is pending approval or suspended.' });
    }
    const otpMeta = await issueOtp({ email, purpose: 'admin_signin', fullName: user.full_name });
    res.json({ message: 'Fresh hub manager security OTP sent to your email.', ...otpMeta });
  } catch (err) {
    next(err);
  }
});

// Logout
router.post('/logout', authenticate, (req, res) => {
  db.prepare(`UPDATE users SET token_version = token_version + 1 WHERE id = ?`).run(req.user.id);
  res.json({ message: 'Logged out successfully.' });
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

export default router;
