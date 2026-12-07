import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter = null;

export function isEmailConfigured() {
  return Boolean(env.EMAIL_HOST && env.EMAIL_USER && env.EMAIL_PASSWORD);
}

function getTransporter() {
  if (!isEmailConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.EMAIL_HOST,
      port: env.EMAIL_PORT,
      secure: env.EMAIL_PORT === 465,
      auth: {
        user: env.EMAIL_USER,
        pass: env.EMAIL_PASSWORD,
      },
    });
  }
  return transporter;
}

export async function sendEmail({ to, subject, html, text }) {
  const mailer = getTransporter();
  if (!mailer) {
    return {
      sent: false,
      configured: false,
      reason: 'SMTP credentials not configured (EMAIL_HOST, EMAIL_USER, EMAIL_PASSWORD).',
    };
  }

  try {
    const info = await mailer.sendMail({
      from: env.EMAIL_FROM,
      to,
      subject,
      text,
      html,
    });
    return { sent: true, configured: true, messageId: info.messageId };
  } catch (err) {
    return { sent: false, configured: true, reason: err.message };
  }
}

export async function sendVerificationEmail(user, rawToken) {
  const verifyUrl = `${env.CLIENT_URL}/verify-email?token=${rawToken}&email=${encodeURIComponent(user.email)}`;
  return sendEmail({
    to: user.email,
    subject: 'Verify your FoodWeb email address',
    text: `Hi ${user.name}, verify your FoodWeb email by visiting: ${verifyUrl}`,
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #eee;border-radius:12px;">
        <h2 style="color:#F15A24;">Welcome to FoodWeb!</h2>
        <p>Hi ${user.name},</p>
        <p>Please verify your email address to activate all features on FoodWeb.</p>
        <a href="${verifyUrl}" style="display:inline-block;padding:12px 24px;background:#F15A24;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Verify Email</a>
        <p style="margin-top:16px;color:#666;font-size:13px;">This link expires in 24 hours.</p>
      </div>
    `,
  });
}

export async function sendPasswordResetEmail(user, rawToken) {
  const resetUrl = `${env.CLIENT_URL}/reset-password?token=${rawToken}&email=${encodeURIComponent(user.email)}`;
  return sendEmail({
    to: user.email,
    subject: 'Reset your FoodWeb password',
    text: `Hi ${user.name}, reset your FoodWeb password here: ${resetUrl}`,
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #eee;border-radius:12px;">
        <h2 style="color:#F15A24;">Password Reset Request</h2>
        <p>Hi ${user.name},</p>
        <p>We received a request to reset your FoodWeb password. Click below to choose a new password:</p>
        <a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background:#F15A24;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Reset Password</a>
        <p style="margin-top:16px;color:#666;font-size:13px;">This link expires in 30 minutes. If you did not request this, you can safely ignore this email.</p>
      </div>
    `,
  });
}
