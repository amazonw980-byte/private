import { randomInt } from 'crypto';

import bcrypt from 'bcryptjs';

import db from './db.js';

export function cleanPhone(raw) {
  let p = String(raw || '').replace(/\D/g, '');
  if (p.length === 12 && p.startsWith('91')) p = p.slice(2);
  if (p.length === 11 && p.startsWith('0')) p = p.slice(1);
  return p.length >= 10 && p.length <= 15 ? p : null;
}

export function cleanEmail(raw) {
  const e = String(raw || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** Detect whether contact is email or phone. */
export function parseContact(raw) {
  const s = String(raw || '').trim();
  if (s.includes('@')) {
    const email = cleanEmail(s);
    return email ? { type: 'email', value: email } : null;
  }
  const phone = cleanPhone(s);
  return phone ? { type: 'phone', value: phone } : null;
}

/** Cryptographically random 6-digit code (100000–999999). */
export function makeOtpCode() {
  return String(randomInt(100000, 1000000));
}

export function storeOtp({ channel, contact, purpose = 'login' }) {
  const code = makeOtpCode();
  const codeHash = bcrypt.hashSync(code, 8);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  try {
    db.prepare(
      `UPDATE otp_codes SET consumed = 1
       WHERE consumed = 0 AND purpose = ?
         AND (contact = ? OR phone = ?)`
    ).run(purpose, contact, contact);
  } catch {
    db.prepare(
      `UPDATE otp_codes SET consumed = 1 WHERE phone = ? AND consumed = 0`
    ).run(contact);
  }

  // Write both contact + phone so older NOT NULL phone columns stay happy.
  try {
    db.prepare(
      `INSERT INTO otp_codes (channel, contact, phone, code_hash, purpose, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(channel, contact, contact, codeHash, purpose, expiresAt);
  } catch {
    db.prepare(
      `INSERT INTO otp_codes (phone, code_hash, expires_at)
       VALUES (?, ?, ?)`
    ).run(contact, codeHash, expiresAt);
  }

  return code;
}

export function verifyStoredOtp({ contact, code, purpose = 'login' }) {
  const row = db.prepare(
    `SELECT * FROM otp_codes
     WHERE consumed = 0 AND purpose = ?
       AND (contact = ? OR phone = ?)
     ORDER BY id DESC LIMIT 1`
  ).get(purpose, contact, contact);

  if (!row) return { ok: false, error: 'No active code. Please request a new one.' };
  if (new Date(row.expires_at) < new Date()) {
    return { ok: false, error: 'Code expired. Please request a new one.' };
  }
  if (row.attempts >= 5) {
    db.prepare('UPDATE otp_codes SET consumed = 1 WHERE id = ?').run(row.id);
    return { ok: false, error: 'Too many attempts. Request a new code.' };
  }
  if (!bcrypt.compareSync(String(code || ''), row.code_hash)) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false, error: 'Incorrect code.' };
  }

  db.prepare('UPDATE otp_codes SET consumed = 1 WHERE id = ?').run(row.id);
  return { ok: true };
}
