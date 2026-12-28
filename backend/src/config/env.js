import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '../..');
const rootDir = path.resolve(backendDir, '..');

// Load root .env first (fallback), then backend/.env (takes precedence)
const rootEnvPath = path.join(rootDir, '.env');
const backendEnvPath = path.join(backendDir, '.env');

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
if (fs.existsSync(backendEnvPath)) {
  dotenv.config({ path: backendEnvPath, override: true });
}

const rawBrevoKey = (process.env.BREVO_API_KEY || '').trim();
const rawBrevoEmail = (process.env.BREVO_SENDER_EMAIL || '').trim();
const configuredOrigins = (process.env.CLIENT_URLS || process.env.CLIENT_URL || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowedOrigins = [...new Set([
  ...configuredOrigins,
  'http://localhost:5173',
  'http://localhost:5174',
])];

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  clientUrl: allowedOrigins[0],
  allowedOrigins,
  dbPath: path.resolve(backendDir, process.env.DB_PATH || './data/foodexpress.db'),
  jwtSecret: process.env.JWT_SECRET || 'foodexpress-jwt-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  otpExpiryMinutes: Number(process.env.OTP_EXPIRY_MINUTES || 5),
  otpResendCooldownSeconds: Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60),
  otpMaxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  devOtpMode: false,
  hubManagerInviteCode:
    process.env.HUB_MANAGER_INVITE_CODE ||
    (process.env.NODE_ENV === 'production' ? '' : 'HUB-DEV-2026'),
  brevo: {
    apiKey: rawBrevoKey === 'YOUR_NEW_API_KEY' ? '' : rawBrevoKey,
    senderEmail: rawBrevoEmail === 'YOUR_VERIFIED_SENDER_EMAIL' ? '' : rawBrevoEmail,
    senderName: (process.env.BREVO_SENDER_NAME || 'FoodExpress').trim(),
  },
};
