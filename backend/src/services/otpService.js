import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { db } from '../config/db.js';
import { env } from '../config/env.js';
import { sendOtpEmail } from './emailService.js';

function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

/**
 * Generates, hashes, stores, and sends a 6-digit OTP via Brevo API.
 * Enforces 60-second resend cooldown and never returns OTP values in API responses.
 */
export async function issueOtp({ email, purpose, fullName }) {
  const normalizedEmail = email.trim().toLowerCase();

  const latest = db
    .prepare(
      `SELECT id, last_sent_at, consumed_at
       FROM otp_verifications
       WHERE email = ? AND purpose = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(normalizedEmail, purpose);

  if (latest && !latest.consumed_at) {
    const lastSentMs = new Date(latest.last_sent_at + 'Z').getTime();
    const elapsedSec = Math.floor((Date.now() - lastSentMs) / 1000);
    if (elapsedSec < env.otpResendCooldownSeconds) {
      const remaining = env.otpResendCooldownSeconds - elapsedSec;
      const err = new Error(`Please wait ${remaining} seconds before requesting a new OTP.`);
      err.statusCode = 429;
      err.retryAfterSeconds = remaining;
      throw err;
    }
  }

  const otp = generateSixDigitOtp();
  const otpHash = await bcrypt.hash(otp, 10);

  // Send email FIRST via Brevo; if delivery fails, do not invalidate or store a phantom OTP
  await sendOtpEmail({ email: normalizedEmail, otp, purpose, fullName });

  db.prepare(
    `UPDATE otp_verifications SET consumed_at = datetime('now')
     WHERE email = ? AND purpose = ? AND consumed_at IS NULL`
  ).run(normalizedEmail, purpose);

  db.prepare(
    `INSERT INTO otp_verifications (email, purpose, otp_hash, max_attempts, expires_at, last_sent_at)
     VALUES (?, ?, ?, ?, datetime('now', '+' || ? || ' minutes'), datetime('now'))`
  ).run(normalizedEmail, purpose, otpHash, env.otpMaxAttempts, env.otpExpiryMinutes);

  return {
    expiresInSeconds: env.otpExpiryMinutes * 60,
    resendCooldownSeconds: env.otpResendCooldownSeconds,
  };
}

/**
 * Verifies a 6-digit OTP against the stored bcrypt hash, checking expiry & attempt limits.
 */
export async function verifyOtpCode({ email, purpose, otp }) {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanOtp = String(otp || '').trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    const err = new Error('Please enter a valid 6-digit OTP.');
    err.statusCode = 400;
    throw err;
  }

  const record = db
    .prepare(
      `SELECT * FROM otp_verifications
       WHERE email = ? AND purpose = ? AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1`
    )
    .get(normalizedEmail, purpose);

  if (!record) {
    const err = new Error('No active OTP found. Please request a new OTP.');
    err.statusCode = 400;
    throw err;
  }

  const expiresMs = new Date(record.expires_at + 'Z').getTime();
  if (Date.now() > expiresMs) {
    db.prepare(`UPDATE otp_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(record.id);
    const err = new Error('OTP has expired (5-minute limit). Please request a new OTP.');
    err.statusCode = 400;
    throw err;
  }

  if (record.attempts >= record.max_attempts) {
    db.prepare(`UPDATE otp_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(record.id);
    const err = new Error('Maximum OTP verification attempts exceeded. Please request a new OTP.');
    err.statusCode = 429;
    throw err;
  }

  const matches = await bcrypt.compare(cleanOtp, record.otp_hash);
  if (!matches) {
    const nextAttempts = record.attempts + 1;
    db.prepare(`UPDATE otp_verifications SET attempts = ? WHERE id = ?`).run(nextAttempts, record.id);
    const remaining = record.max_attempts - nextAttempts;
    if (remaining <= 0) {
      db.prepare(`UPDATE otp_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(record.id);
    }
    const err = new Error(
      remaining > 0
        ? `Invalid OTP. ${remaining} attempt(s) remaining.`
        : 'Invalid OTP. Maximum attempts reached; please request a new OTP.'
    );
    err.statusCode = 400;
    throw err;
  }

  db.prepare(`UPDATE otp_verifications SET consumed_at = datetime('now') WHERE id = ?`).run(record.id);
  return true;
}
