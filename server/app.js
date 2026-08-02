// ---------------------------------------------------------------------------
// IndusCadre server — static site + auth / onboarding / report API
// ---------------------------------------------------------------------------

import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import db from './db.js';
import { checkPreEligibilityMulti, COUNTRIES, PROFESSIONS, normalizeCountries } from './eligibility.js';
import { parseContact, cleanPhone, cleanEmail, storeOtp, verifyStoredOtp } from './otp.js';
import { sendWhatsAppOtp, sendWhatsAppText, whatsappConfigured } from './whatsapp.js';
import { sendEmailOtp, sendEmailReport, emailConfigured } from './email.js';
import { generateEligibilityReport, geminiConfigured } from './gemini.js';
import {
  uploadDocument,
  upsertCandidateRemote,
  saveReportRemote,
  supabaseConfigured,
} from './supabase.js';
import { createMockTestRouter } from './mock-test/routes.js';
import { createTutorRouter } from './tutor/routes.js';
import { createCoursesRouter } from './courses/routes.js';
import { createCounsellorRouter } from './counsellor/routes.js';
import { createAdminRouter } from './admin/routes.js';
import { mysqlConfigured, mysqlPing } from './mysql/pool.js';

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change-me';
const OTP_DEV_MODE = String(process.env.OTP_DEV_MODE || 'true') === 'true';
const SERVE_FRONTEND = String(process.env.SERVE_FRONTEND || 'true') !== 'false';

/** Comma-separated allowed frontend origins, e.g. https://induscadre.pages.dev,http://localhost:5500 */
function allowedOrigins() {
  const raw = process.env.CORS_ORIGINS || process.env.FRONTEND_URL || '';
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const ok = /pdf|msword|officedocument|jpeg|jpg|png|webp/i.test(file.mimetype)
      || /\.(pdf|docx?|jpe?g|png|webp)$/i.test(file.originalname || '');
    cb(ok ? null : new Error('Unsupported file type'), ok);
  },
});

const corsOrigins = allowedOrigins();
app.use(cors({
  origin(origin, cb) {
    // Same-origin / curl / server-to-server (no Origin header)
    if (!origin) return cb(null, true);
    if (corsOrigins.length === 0) {
      // Dev-friendly default: reflect request origin (credentials-compatible)
      return cb(null, true);
    }
    const ok = corsOrigins.includes(origin.replace(/\/$/, ''));
    if (!ok) console.warn('[cors] blocked origin:', origin);
    return cb(null, ok);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['Content-Disposition'],
  maxAge: 86400,
}));
app.options('*', cors());
app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(join(__dirname, '..', 'uploads')));

function readinessScore({ course_mode, course_years, experience }) {
  let s = 0;
  if ((course_mode || '').toLowerCase().includes('full')) s += 25;
  const years = parseInt(course_years, 10);
  if (years >= 4) s += 25; else if (years === 3) s += 18; else if (years === 2) s += 8;
  const exp = (experience || '').toLowerCase();
  if (exp.includes('5')) s += 30; else if (exp.includes('3')) s += 22; else if (exp.includes('1')) s += 12;
  return Math.min(100, s);
}

function currentCandidate(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET);
    const row = db.prepare('SELECT id, phone, email, name FROM candidates WHERE id = ?').get(payload.id);
    if (!row) return null;
    return { id: row.id, phone: row.phone, email: row.email, name: row.name };
  } catch {
    return null;
  }
}

function adminEmailList() {
  return String(
    process.env.ADMIN_EMAILS
    || process.env.MOCK_TEST_ADMIN_EMAILS
    || process.env.GMAIL_USER
    || ''
  )
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function isAdminEmail(email) {
  if (!email) return false;
  return adminEmailList().includes(String(email).toLowerCase());
}

function isAdminUser(user) {
  if (!user) return false;
  if (isAdminEmail(user.email)) return true;
  if (String(process.env.MOCK_TEST_ADMIN_IDS || '').split(',').map((s) => s.trim()).includes(String(user.id))) {
    return true;
  }
  return false;
}

/** Ensure an admin account exists for a known admin email (OTP login ready). */
function ensureAdminCandidate(email) {
  const existing = db.prepare('SELECT * FROM candidates WHERE email = ?').get(email);
  if (existing) return existing;
  const info = db.prepare(`
    INSERT INTO candidates (email, name, email_verified, onboarding_done, created_at)
    VALUES (?, ?, 1, 1, datetime('now'))
  `).run(email, 'Admin');
  return db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
}

function requireAuth(req, res, next) {
  const user = currentCandidate(req);
  if (!user) return res.status(401).json({ error: 'Please log in first.', needsAuth: true });
  req.user = { ...user, isAdmin: isAdminUser(user) };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ error: 'Admin access required.' });
  next();
}

function optionalAuth(req, _res, next) {
  const user = currentCandidate(req);
  req.user = user ? { ...user, isAdmin: isAdminUser(user) } : null;
  next();
}

function publicCandidate(row) {
  if (!row) return null;
  const countries = normalizeCountries(row.target_country);
  return {
    id: row.id,
    phone: row.phone,
    email: row.email,
    name: row.name,
    age: row.age,
    degree_year: row.degree_year,
    target_country: countries[0] || row.target_country,
    target_countries: countries,
    work_experience: row.work_experience,
    profession: row.profession,
    resume_url: row.resume_url,
    marksheet_url: row.marksheet_url,
    onboarding_done: Boolean(row.onboarding_done),
  };
}

function signToken(candidate) {
  return jwt.sign(
    { id: candidate.id, phone: candidate.phone, email: candidate.email },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

function findCandidateByContact(contact) {
  if (!contact) return null;
  if (contact.type === 'email') {
    return db.prepare('SELECT * FROM candidates WHERE email = ?').get(contact.value);
  }
  return db.prepare('SELECT * FROM candidates WHERE phone = ?').get(contact.value);
}

// ------------------------- meta -------------------------

app.get('/api/health', async (_req, res) => {
  let mysql = { ok: false, reason: 'not_configured' };
  try {
    mysql = await mysqlPing();
  } catch (err) {
    mysql = { ok: false, error: err.message };
  }
  res.json({
    ok: true,
    mode: SERVE_FRONTEND ? 'full' : 'api-only',
    services: {
      otp_dev_mode: OTP_DEV_MODE,
      whatsapp: whatsappConfigured(),
      email: emailConfigured(),
      gemini: geminiConfigured(),
      supabase: supabaseConfigured,
      mysql,
      cors_origins: corsOrigins,
      frontend_url: process.env.FRONTEND_URL || null,
    },
  });
});

app.get('/api/meta/onboarding', (_req, res) => {
  res.json({ countries: COUNTRIES, professions: PROFESSIONS });
});

app.get('/api/me', (req, res) => {
  const me = currentCandidate(req);
  if (!me) return res.status(401).json({ error: 'Not logged in.' });
  const row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(me.id);
  if (!row) return res.status(404).json({ error: 'Account not found.' });
  res.json({
    candidate: publicCandidate(row),
    isAdmin: isAdminUser({ id: row.id, email: row.email }),
  });
});

// ------------------------- login OTP -------------------------

app.post('/api/auth/send-otp', async (req, res) => {
  const contact = parseContact(req.body.contact || req.body.phone || req.body.email);
  if (!contact) {
    return res.status(400).json({ error: 'Enter a valid email address or 10-digit mobile number.' });
  }

  const purpose = 'login';
  const code = storeOtp({
    channel: contact.type === 'email' ? 'email' : 'whatsapp',
    contact: contact.value,
    purpose,
  });

  const devCodes = {};
  let deliveryNote = '';
  try {
    if (contact.type === 'email') {
      const sent = await sendEmailOtp(contact.value, code);
      if (sent.mode === 'live') {
        deliveryNote = `OTP sent to ${contact.value}.`;
      } else {
        // Show code on screen when email delivery falls back (Render SMTP blocks, etc.)
        devCodes.email = code;
        deliveryNote = 'Email delivery unavailable — use the on-screen code.';
      }
    } else {
      await sendWhatsAppOtp(contact.value, code);
      if (OTP_DEV_MODE || !whatsappConfigured()) {
        console.log(`\n  [DEV] Login OTP for ${contact.value}: ${code}\n`);
        devCodes.phone = code;
        devCodes.whatsapp = code;
      }
    }
  } catch (err) {
    // Still allow login via on-screen code if provider throws
    console.error('[auth] send-otp delivery error:', err.message);
    if (contact.type === 'email') {
      devCodes.email = code;
      deliveryNote = 'Could not email OTP — use the on-screen code.';
    } else {
      return res.status(502).json({ error: err.message || 'Could not send OTP.' });
    }
  }

  res.json({
    ok: true,
    contactType: contact.type,
    contactMasked: contact.type === 'email'
      ? contact.value.replace(/(.{2}).+(@.+)/, '$1***$2')
      : '******' + contact.value.slice(-4),
    deliveryNote,
    ...(Object.keys(devCodes).length ? { devCodes } : {}),
  });
});

app.post('/api/auth/verify-otp', (req, res) => {
  const contact = parseContact(req.body.contact || req.body.phone || req.body.email);
  const code = String(req.body.code || '');
  if (!contact) return res.status(400).json({ error: 'Enter a valid email or mobile number.' });

  const result = verifyStoredOtp({ contact: contact.value, code, purpose: 'login' });
  if (!result.ok) return res.status(400).json({ error: result.error });

  let candidate = findCandidateByContact(contact);
  // Auto-provision admin accounts on first login with an allowlisted email
  if (!candidate && contact.type === 'email' && isAdminEmail(contact.value)) {
    candidate = ensureAdminCandidate(contact.value);
  }
  if (!candidate) {
    return res.status(404).json({
      error: 'No account found for this contact. Please sign up to create one.',
      needsSignup: true,
    });
  }

  db.prepare(`UPDATE candidates SET last_login_at = datetime('now'),
    ${contact.type === 'email' ? 'email_verified' : 'phone_verified'} = 1
    WHERE id = ?`).run(candidate.id);
  candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidate.id);

  const token = signToken(candidate);
  const admin = isAdminUser({ id: candidate.id, email: candidate.email });
  res.json({
    token,
    candidate: publicCandidate(candidate),
    isAdmin: admin,
    redirect: admin ? '/admin' : null,
  });
});

app.post('/api/otp/send', async (req, res) => {
  const contact = parseContact(req.body.phone || req.body.contact || req.body.email);
  if (!contact) {
    return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
  }
  const code = storeOtp({
    channel: contact.type === 'email' ? 'email' : 'whatsapp',
    contact: contact.value,
    purpose: 'login',
  });
  try {
    if (contact.type === 'email') await sendEmailOtp(contact.value, code);
    else await sendWhatsAppOtp(contact.value, code);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Could not send the code.' });
  }
  const payload = { ok: true };
  if (OTP_DEV_MODE || !whatsappConfigured() || !emailConfigured()) {
    payload.devCode = code;
    console.log(`\n  [DEV] Login code for ${contact.value} is ${code}\n`);
  }
  res.json(payload);
});

// ------------------------- onboarding step 1 -------------------------

app.post('/api/onboarding/check-eligibility', (req, res) => {
  const countries = normalizeCountries(
    req.body.target_countries ?? req.body.target_country
  );
  const profile = {
    full_name: req.body.full_name || req.body.name,
    age: req.body.age,
    degree_year: req.body.degree_year,
    target_countries: countries,
    target_country: countries[0],
    work_experience: req.body.work_experience,
    profession: req.body.profession,
  };

  const result = checkPreEligibilityMulti(profile);

  db.prepare(`
    INSERT INTO pre_eligibility_checks
      (full_name, age, degree_year, target_country, work_experience, profession, eligible, reasons_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    profile.full_name || null,
    parseInt(profile.age, 10) || null,
    profile.degree_year || null,
    JSON.stringify(countries),
    profile.work_experience || null,
    profile.profession || null,
    result.eligible ? 1 : 0,
    JSON.stringify(result.reasons || [])
  );

  res.json(result);
});

// ------------------------- onboarding step 2: email OTP only -------------------------

app.post('/api/onboarding/send-otps', async (req, res) => {
  const phone = cleanPhone(req.body.phone);
  const email = cleanEmail(req.body.email);
  if (!phone) return res.status(400).json({ error: 'Enter a valid mobile number.' });
  if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });

  const existingPhone = db.prepare('SELECT id FROM candidates WHERE phone = ?').get(phone);
  const existingEmail = db.prepare('SELECT id FROM candidates WHERE email = ?').get(email);
  if (existingPhone || existingEmail) {
    return res.status(409).json({
      error: 'An account already exists with this phone or email. Please log in instead.',
    });
  }

  // Email OTP only — random 6-digit code to the candidate's address.
  const emailCode = storeOtp({ channel: 'email', contact: email, purpose: 'onboard_email' });

  try {
    const emailSent = await sendEmailOtp(email, emailCode);
    const payload = { ok: true, emailedTo: email, delivered: emailSent.mode === 'live' };
    // Only echo the code when the email provider could not deliver it.
    if (emailSent.mode !== 'live') {
      payload.devCodes = { email: emailCode };
    }
    res.json(payload);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Could not send email OTP.' });
  }
});

app.post('/api/onboarding/register', upload.fields([
  { name: 'resume', maxCount: 1 },
  { name: 'marksheet', maxCount: 1 },
]), async (req, res) => {
  try {
    const phone = cleanPhone(req.body.phone);
    const email = cleanEmail(req.body.email);
    const emailCode = String(req.body.email_otp || req.body.emailCode || '');

    if (!phone || !email) {
      return res.status(400).json({ error: 'Phone and email are required.' });
    }

    const emailOk = verifyStoredOtp({ contact: email, code: emailCode, purpose: 'onboard_email' });
    if (!emailOk.ok) return res.status(400).json({ error: emailOk.error || 'Incorrect email OTP.' });

    let targetCountries = normalizeCountries(
      req.body.target_countries ?? req.body.target_country
    );
    // FormData may send repeated fields or a JSON string
    if (!targetCountries.length && typeof req.body.target_countries === 'string') {
      targetCountries = normalizeCountries(req.body.target_countries);
    }

    const profile = {
      name: req.body.full_name || req.body.name,
      age: parseInt(req.body.age, 10) || null,
      degree_year: req.body.degree_year,
      target_countries: targetCountries,
      target_country: targetCountries[0] || null,
      work_experience: req.body.work_experience,
      profession: req.body.profession,
    };

    const gate = checkPreEligibilityMulti({
      full_name: profile.name,
      age: profile.age,
      degree_year: profile.degree_year,
      target_countries: profile.target_countries,
      work_experience: profile.work_experience,
      profession: profile.profession,
    });
    if (!gate.eligible) {
      return res.status(400).json({ error: gate.message, reasons: gate.reasons });
    }

    // Persist destinations that passed the check
    const storedCountries = gate.target_countries?.length
      ? gate.target_countries
      : targetCountries;
    const targetCountryStored = JSON.stringify(storedCountries);

    if (db.prepare('SELECT id FROM candidates WHERE phone = ? OR email = ?').get(phone, email)) {
      return res.status(409).json({ error: 'Account already exists. Please log in.' });
    }

    let resumeUrl = null;
    let marksheetUrl = null;
    let resumeText = '';

    const resumeFile = req.files?.resume?.[0];
    const marksheetFile = req.files?.marksheet?.[0];
    if (!resumeFile) return res.status(400).json({ error: 'Please upload your resume (PDF or DOCX).' });
    if (!marksheetFile) return res.status(400).json({ error: 'Please upload your marksheet (PDF or image).' });

    const resumeUp = await uploadDocument(resumeFile, 'resumes');
    const markUp = await uploadDocument(marksheetFile, 'marksheets');
    resumeUrl = resumeUp.url;
    marksheetUrl = markUp.url;

    // Lightweight text sniff for LLM (binary PDFs won't yield much — Gemini still gets structured profile)
    try {
      resumeText = resumeFile.buffer.toString('utf8').replace(/[^\x09\x0A\x0D\x20-\x7E]/g, ' ').slice(0, 4000);
    } catch { resumeText = ''; }

    const info = db.prepare(`
      INSERT INTO candidates
        (phone, email, name, age, degree_year, target_country, work_experience, profession,
         resume_url, marksheet_url, resume_text, phone_verified, email_verified, onboarding_done, last_login_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, datetime('now'))
    `).run(
      phone,
      email,
      profile.name,
      profile.age,
      profile.degree_year,
      targetCountryStored,
      profile.work_experience,
      profile.profession,
      resumeUrl,
      marksheetUrl,
      resumeText
    );

    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
    await upsertCandidateRemote(candidate);

    const token = signToken(candidate);
    res.json({ ok: true, token, candidate: publicCandidate(candidate) });
  } catch (err) {
    console.error('[register]', err);
    res.status(500).json({ error: err.message || 'Registration failed.' });
  }
});

// ------------------------- eligibility report -------------------------

app.post('/api/reports/generate', async (req, res) => {
  const me = currentCandidate(req);
  if (!me) return res.status(401).json({ error: 'Please log in first.' });

  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(me.id);
  if (!candidate) return res.status(404).json({ error: 'Account not found.' });

  try {
    const enriched = {
      ...candidate,
      target_countries: normalizeCountries(candidate.target_country),
    };
    const { report, whatsappText, emailHtml, emailText } = await generateEligibilityReport(
      enriched,
      candidate.resume_text || ''
    );

    let sentWhatsapp = 0;
    let sentEmail = 0;

    if (candidate.phone) {
      try {
        await sendWhatsAppText(candidate.phone, whatsappText);
        sentWhatsapp = 1;
      } catch (err) {
        console.warn('[report] whatsapp:', err.message);
      }
    }
    if (candidate.email) {
      try {
        await sendEmailReport(candidate.email, {
          name: candidate.name,
          subject: 'Your IndusCadre Eligibility Report',
          html: emailHtml,
          text: emailText,
        });
        sentEmail = 1;
      } catch (err) {
        console.warn('[report] email:', err.message);
      }
    }

    db.prepare(`
      INSERT INTO eligibility_reports (candidate_id, report_json, sent_whatsapp, sent_email)
      VALUES (?, ?, ?, ?)
    `).run(candidate.id, JSON.stringify(report), sentWhatsapp, sentEmail);

    await saveReportRemote({
      candidate_id: candidate.id,
      phone: candidate.phone,
      email: candidate.email,
      report_json: report,
    });

    res.json({
      ok: true,
      report,
      emailHtml,
      downloadHtml: emailHtml,
      delivered: { whatsapp: Boolean(sentWhatsapp), email: Boolean(sentEmail) },
      mode: {
        whatsapp: whatsappConfigured() && !OTP_DEV_MODE ? 'live' : 'dev',
        email: emailConfigured() && !OTP_DEV_MODE ? 'live' : 'dev',
        llm: report.source || 'rules',
      },
    });
  } catch (err) {
    console.error('[report]', err);
    res.status(500).json({ error: err.message || 'Could not generate report.' });
  }
});

// ------------------------- legacy APIs (eligibility page, counselling, leads) -------------------------

app.post('/api/otp/verify', (req, res) => {
  const contact = parseContact(req.body.phone || req.body.contact);
  if (!contact) return res.status(400).json({ error: 'Enter a valid mobile number.' });
  const result = verifyStoredOtp({ contact: contact.value, code: req.body.code, purpose: 'login' });
  if (!result.ok) return res.status(400).json({ error: result.error });

  let candidate = findCandidateByContact(contact);
  if (!candidate) {
    const info = db.prepare(
      `INSERT INTO candidates (phone, name, last_login_at, phone_verified) VALUES (?, ?, datetime('now'), 1)`
    ).run(contact.value, req.body.name || null);
    candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
  } else {
    db.prepare(`UPDATE candidates SET last_login_at = datetime('now'), phone_verified = 1 WHERE id = ?`).run(candidate.id);
    candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidate.id);
  }
  res.json({ token: signToken(candidate), candidate: publicCandidate(candidate) });
});

app.post('/api/eligibility', (req, res) => {
  const me = currentCandidate(req);
  const d = req.body || {};
  const score = readinessScore(d);
  db.prepare(`
    INSERT INTO eligibility_submissions
    (candidate_id, country, profession, institution, course_mode, course_years, experience, readiness_score)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(me ? me.id : null, d.country, d.profession, d.institution, d.course_mode, d.course_years, d.experience, score);
  res.json({ ok: true, readiness_score: score });
});

app.post('/api/counselling', (req, res) => {
  const me = currentCandidate(req);
  const d = req.body || {};
  const path = [{ title: 'Free eligibility check', detail: 'Confirm your degree and experience qualify' }];
  const eng = (d.english_status || '').toLowerCase();
  if (eng.includes('not') || eng.includes('what')) {
    path.push({ title: 'English preparation (OET)', detail: "We'll get you to the required score" });
  }
  path.push({ title: 'Licensing exam and DataFlow', detail: 'We handle the paperwork and prep' });
  path.push({ title: 'Placement and arrival', detail: 'A job, and support once you land' });

  db.prepare(`
    INSERT INTO counselling_responses (candidate_id, journey_stage, profession, english_status, destination)
    VALUES (?, ?, ?, ?, ?)
  `).run(me ? me.id : null, d.journey_stage, d.profession, d.english_status, d.destination);

  res.json({ ok: true, recommended_path: path });
});

app.post('/api/leads', (req, res) => {
  const d = req.body || {};
  db.prepare(`
    INSERT INTO leads (kind, name, contact, profession, message, source)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(d.kind || 'candidate', d.name, d.contact, d.profession, d.message, d.source || 'website');
  res.json({ ok: true });
});

// ------------------------- Mock Test module -------------------------
app.use('/api/mock-tests', createMockTestRouter({ requireAuth, requireAdmin, optionalAuth }));

// ------------------------- AI Language Tutor -------------------------
app.use('/api/tutor', createTutorRouter({ requireAuth }));

// ------------------------- Courses + checkout -------------------------
app.use('/api/courses', createCoursesRouter({ requireAuth }));
app.use('/api/counsellor', createCounsellorRouter({ optionalAuth }));
app.use('/api/admin', createAdminRouter({ requireAuth, requireAdmin }));

const sendPublic = (rel) => (_req, res) => res.sendFile(join(__dirname, '..', 'public', rel));

if (SERVE_FRONTEND) {
  // SPA / page routes (monolith mode)
  app.get('/courses', sendPublic('courses/index.html'));
  app.get('/courses/eligibility', sendPublic('courses/eligibility.html'));
  app.get('/checkout', sendPublic('checkout/index.html'));
  app.get('/checkout/success', sendPublic('checkout/success.html'));
  app.get('/checkout/failed', sendPublic('checkout/failed.html'));
  app.get('/admin', sendPublic('admin/index.html'));
  app.get('/services', sendPublic('services/index.html'));
  app.get('/services/:slug', sendPublic('services/index.html'));
  app.get('/legal/:slug', sendPublic('legal/index.html'));
}

// API docs (OpenAPI-lite)
app.get('/api/docs', (_req, res) => {
  res.json({
    openapi: '3.0.0',
    info: { title: 'IndusCadre API', version: '1.2.0' },
    servers: [{ url: process.env.APP_URL || `http://localhost:${PORT}` }],
    paths: {
      '/api/health': { get: { summary: 'Health check' } },
      '/api/courses/catalog': { get: { summary: 'List published courses' } },
      '/api/courses/checkout/pay': { post: { summary: 'Complete enrolment payment (auth)' } },
      '/api/tutor/*': { description: 'AI Language Tutor module' },
      '/api/mock-tests/*': { description: 'Mock CBT module' },
      '/api/counsellor/chat': { post: { summary: 'Ask AI career counsellor' } },
      '/api/admin/dashboard': { get: { summary: 'Admin analytics (admin only)' } },
    },
  });
});

if (SERVE_FRONTEND) {
  // Mock test + tutor deep links
  const mockTestIndex = join(__dirname, '..', 'public', 'mock-test', 'index.html');
  app.get('/mock-test', (_req, res) => res.sendFile(mockTestIndex));
  app.get(/^\/mock-test\/(?!.*\.).*/, (_req, res) => res.sendFile(mockTestIndex));
  const tutorIndex = join(__dirname, '..', 'public', 'tutor', 'index.html');
  app.get('/tutor', (_req, res) => res.sendFile(tutorIndex));
  app.get(/^\/tutor\/(?!.*\.).*/, (_req, res) => res.sendFile(tutorIndex));
  app.use(express.static(join(__dirname, '..', 'public')));
} else {
  app.get('/', (_req, res) => {
    res.json({
      name: 'IndusCadre API',
      mode: 'api-only',
      docs: '/api/docs',
      health: '/api/health',
      frontend: process.env.FRONTEND_URL || null,
    });
  });
}

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.message });
  }
  if (err) return res.status(400).json({ error: err.message || 'Request failed.' });
  res.status(500).json({ error: 'Server error.' });
});

app.listen(PORT, () => {
  // Seed allowlisted admin emails so first OTP login works without signup
  for (const email of adminEmailList()) {
    try { ensureAdminCandidate(email); } catch (e) { /* ignore */ }
  }
  console.log(`\n  IndusCadre ${SERVE_FRONTEND ? 'full stack' : 'API-only'} is running.`);
  console.log(`  URL: http://localhost:${PORT}`);
  if (!SERVE_FRONTEND) console.log(`  Frontend should call this API (set CORS_ORIGINS).`);
  console.log('\n  Integrations:');
  console.log(`    OTP_DEV_MODE  = ${OTP_DEV_MODE}`);
  console.log(`    WhatsApp      = ${whatsappConfigured() ? 'configured' : 'dev / console'}`);
  console.log(`    Resend email  = ${emailConfigured() ? 'configured' : 'dev / console'}`);
  console.log(`    Gemini        = ${geminiConfigured() ? 'configured' : 'rules fallback'}`);
  console.log(`    Supabase      = ${supabaseConfigured ? 'configured' : 'local SQLite'}`);
  console.log(`    MySQL         = ${mysqlConfigured() ? 'configured' : 'not set'}`);
  console.log(`    Admin emails  = ${adminEmailList().join(', ') || '(none)'}`);
  console.log(`    CORS origins  = ${corsOrigins.length ? corsOrigins.join(', ') : '(reflect any — set CORS_ORIGINS in prod)'}\n`);
});
