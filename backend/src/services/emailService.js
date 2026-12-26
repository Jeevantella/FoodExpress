import { env } from '../config/env.js';

const PURPOSE_LABELS = {
  signup: 'Account Verification',
  signin: 'Customer Sign-In Verification',
  admin_signin: 'Administrator Security Verification',
  password_reset: 'Password Reset Verification',
};

/**
 * Sends a 6-digit OTP email using the Brevo Transactional Email API.
 * Never falls back to fake/bypassed delivery or exposes OTPs in logs.
 */
export async function sendOtpEmail({ email, otp, purpose, fullName }) {
  if (!env.brevo.apiKey || !env.brevo.senderEmail) {
    const err = new Error(
      'Email OTP service is not configured. Please add BREVO_API_KEY and BREVO_SENDER_EMAIL to backend/.env.'
    );
    err.statusCode = 503;
    throw err;
  }

  const purposeTitle = PURPOSE_LABELS[purpose] || 'Verification Code';
  const subject = `FoodExpress — ${purposeTitle} OTP`;
  const htmlContent = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #fed7aa; border-radius: 16px;">
      <div style="display: flex; align-items: center; margin-bottom: 18px;">
        <span style="background: #f97316; color: #ffffff; font-weight: 800; font-size: 16px; padding: 8px 14px; border-radius: 10px;">FoodExpress</span>
      </div>
      <h2 style="color: #0f172a; margin: 0 0 10px; font-size: 20px;">${purposeTitle}</h2>
      <p style="color: #475569; font-size: 14px; line-height: 1.5; margin: 0 0 16px;">
        Hello ${fullName || 'Customer'},<br />
        Use the 6-digit one-time password below to complete your ${purposeTitle.toLowerCase()}:
      </p>
      <div style="background: #fff7ed; border: 1px dashed #fb923c; border-radius: 12px; padding: 18px; text-align: center; margin: 18px 0;">
        <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #ea580c; font-family: monospace;">${otp}</span>
      </div>
      <p style="color: #64748b; font-size: 12px; line-height: 1.5; margin: 0;">
        This code expires in <strong>${env.otpExpiryMinutes} minutes</strong>. For your security, never share this code with anyone.
      </p>
      <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 20px 0;" />
      <p style="color: #94a3b8; font-size: 11px; margin: 0;">FoodExpress — Smart Food Delivery Management System</p>
    </div>
  `;

  let response;
  try {
    response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': env.brevo.apiKey,
      },
      body: JSON.stringify({
        sender: {
          name: env.brevo.senderName,
          email: env.brevo.senderEmail,
        },
        to: [
          {
            email,
            name: fullName || email,
          },
        ],
        subject,
        htmlContent,
      }),
    });
  } catch (networkErr) {
    const err = new Error(`Unable to reach Brevo email service: ${networkErr.message}`);
    err.statusCode = 502;
    throw err;
  }

  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    const detail = errPayload.message || `HTTP ${response.status}`;
    const err = new Error(`Failed to send OTP email via Brevo (${detail}). Please check Brevo credentials.`);
    err.statusCode = 502;
    throw err;
  }

  return { deliveredVia: 'brevo' };
}
