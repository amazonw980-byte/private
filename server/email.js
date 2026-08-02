/**
 * Email — OTP + reports.
 * Priority: Gmail SMTP (can email any candidate) → Resend → on-screen fallback.
 *
 * Resend with onboarding@resend.dev can ONLY email your Resend account inbox.
 * To email any candidate either:
 *   A) Verify a domain at resend.com/domains and set RESEND_FROM_EMAIL, or
 *   B) Set GMAIL_USER + GMAIL_APP_PASSWORD (Google App Password).
 */

import { Resend } from 'resend';
import nodemailer from 'nodemailer';

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY) || gmailConfigured();
}

function gmailConfigured() {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

function getResend() {
  return new Resend(process.env.RESEND_API_KEY);
}

function fromAddress() {
  return process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
}

function isResendRecipientRestriction(error) {
  const msg = String(error?.message || error || '');
  return /only send testing emails|verify a domain|not authorized to send/i.test(msg);
}

async function sendViaGmail({ to, subject, html, text }) {
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });
  const info = await transporter.sendMail({
    from: `IndusCadre <${process.env.GMAIL_USER}>`,
    to,
    subject,
    html,
    text,
  });
  return { id: info.messageId };
}

async function sendViaResend({ to, subject, html, text }) {
  const { data, error } = await getResend().emails.send({
    from: fromAddress(),
    to: [to],
    subject,
    html,
    text,
  });
  if (error) {
    const err = new Error(error.message || 'Resend send failed');
    err.resend = error;
    err.restriction = isResendRecipientRestriction(error);
    throw err;
  }
  return { id: data?.id };
}

/**
 * Send a random 6-digit OTP to the candidate's email only.
 */
export async function sendEmailOtp(to, code) {
  const otp = String(code);
  const subject = 'Your IndusCadre verification code';
  const html = `
    <div style="font-family:Georgia,serif;color:#253150;line-height:1.5">
      <h2 style="margin:0 0 12px">IndusCadre</h2>
      <p>Your verification code is:</p>
      <p style="font-size:28px;letter-spacing:6px;font-weight:600">${otp}</p>
      <p style="color:#5c6579;font-size:14px">Valid for 5 minutes. If you did not request this, ignore this email.</p>
    </div>
  `;
  const text = `Your IndusCadre verification code is ${otp}. Valid for 5 minutes.`;

  // 1) Gmail — works for any recipient
  if (gmailConfigured()) {
    try {
      const sent = await sendViaGmail({ to, subject, html, text });
      console.log(`[email] OTP emailed via Gmail to ${to} (${sent.id})`);
      return { ok: true, mode: 'live', provider: 'gmail', id: sent.id };
    } catch (err) {
      console.error('[email] Gmail OTP failed:', err.message);
      // fall through to Resend
    }
  }

  // 2) Resend
  if (process.env.RESEND_API_KEY) {
    try {
      const sent = await sendViaResend({ to, subject, html, text });
      console.log(`[email] OTP emailed via Resend to ${to} (${sent.id})`);
      return { ok: true, mode: 'live', provider: 'resend', id: sent.id };
    } catch (err) {
      console.error('[email] Resend OTP failed for', to, ':', err.message);
      if (!err.restriction) throw new Error(err.message || 'Could not send email OTP.');
      // Domain restriction — fall through to on-screen code
      console.log(`\n  [FALLBACK] Email OTP for ${to}: ${otp}\n`);
    }
  } else if (!gmailConfigured()) {
    console.log(`\n  [DEV] Email OTP for ${to}: ${otp}\n`);
  }

  return { ok: true, mode: 'fallback', shownCode: otp };
}

export async function sendEmailReport(to, { name, subject, html, text }) {
  const payload = {
    to,
    subject: subject || 'Your IndusCadre Eligibility Report',
    html: html || `<p>Eligibility report for ${name || 'candidate'}.</p>`,
    text: text || undefined,
  };

  if (gmailConfigured()) {
    try {
      const sent = await sendViaGmail(payload);
      return { ok: true, mode: 'live', provider: 'gmail', id: sent.id };
    } catch (err) {
      console.error('[email] Gmail report failed:', err.message);
    }
  }

  if (process.env.RESEND_API_KEY) {
    try {
      const sent = await sendViaResend(payload);
      return { ok: true, mode: 'live', provider: 'resend', id: sent.id };
    } catch (err) {
      console.error('[email] Resend report failed for', to, ':', err.message);
      if (err.restriction) return { ok: true, mode: 'fallback' };
      throw new Error(err.message || 'Could not send eligibility report email.');
    }
  }

  console.log(`\n  [DEV] Email report to ${to}\n`);
  return { ok: true, mode: 'dev' };
}
