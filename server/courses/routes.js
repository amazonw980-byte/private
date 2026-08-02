/**
 * Courses + checkout + coupons — SQLite module (MySQL schema in server/mysql/schema.sql).
 */
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { Router } from 'express';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.COURSES_DATABASE_URL?.replace(/^file:/, '')
  || join(__dirname, '..', 'courses.db');
const parent = dirname(dbPath);
if (!existsSync(parent)) mkdirSync(parent, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

const _prepare = db.prepare.bind(db);
db.prepare = (sql) => {
  const stmt = _prepare(sql);
  return {
    run(...params) {
      const info = stmt.run(...params);
      return { changes: info.changes, lastInsertRowid: info.lastInsertRowid };
    },
    get(...params) { return stmt.get(...params); },
    all(...params) { return stmt.all(...params); },
  };
};

db.exec(`
CREATE TABLE IF NOT EXISTS course_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT,
  description TEXT,
  image_url TEXT,
  price_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  gst_percent REAL NOT NULL DEFAULT 18,
  level TEXT,
  duration_hours INTEGER,
  status TEXT NOT NULL DEFAULT 'published',
  eligibility_json TEXT
);
CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL,
  discount_value INTEGER NOT NULL,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER NOT NULL,
  course_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(candidate_id, course_id)
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER NOT NULL,
  enrollment_id INTEGER,
  course_id INTEGER NOT NULL,
  amount_paise INTEGER NOT NULL,
  gst_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  coupon_code TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created',
  billing_json TEXT,
  invoice_no TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
`);

function seed() {
  const n = db.prepare('SELECT COUNT(*) AS c FROM courses').get().c;
  if (n > 0) return;
  db.prepare('INSERT INTO course_categories (slug, name) VALUES (?, ?)').run('language', 'Language');
  db.prepare('INSERT INTO course_categories (slug, name) VALUES (?, ?)').run('licensing', 'Licensing Prep');
  db.prepare('INSERT INTO course_categories (slug, name) VALUES (?, ?)').run('coaching', 'Coaching');
  const cats = Object.fromEntries(db.prepare('SELECT id, slug FROM course_categories').all().map((r) => [r.slug, r.id]));
  const courses = [
    ['oet-english', 'OET English for Healthcare', 'Hindi → English licensing track', 'Prepare for OET with healthcare scenarios: listening, speaking, reading, writing.', cats.language, 1499900, 200000, 'Intermediate', 60],
    ['gulf-arabic', 'Gulf Arabic Foundations', 'Hindi → Arabic for daily work', 'Beginner Arabic for Gulf workplaces: greetings, numbers, job phrases, patient talk.', cats.language, 999900, 100000, 'Beginner', 40],
    ['prometric-nurse', 'Prometric Prep — Nursing', 'Licensing exam coaching', 'MCQ practice, timed mocks, and topic remediation for nursing Prometric routes.', cats.licensing, 1999900, 0, 'All levels', 80],
    ['dataflow-docs', 'Document & DataFlow Coaching', 'File readiness programme', 'Guided coaching to assemble verification documents and track DataFlow milestones.', cats.coaching, 799900, 50000, 'All levels', 20],
  ];
  const ins = db.prepare(`
    INSERT INTO courses (slug, title, subtitle, description, category_id, price_paise, discount_paise, level, duration_hours, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published')
  `);
  for (const c of courses) ins.run(...c);
  db.prepare(`INSERT INTO coupons (code, discount_type, discount_value, max_uses, active) VALUES (?, ?, ?, ?, 1)`)
    .run('WELCOME10', 'percent', 10, 1000);
  db.prepare(`INSERT INTO coupons (code, discount_type, discount_value, max_uses, active) VALUES (?, ?, ?, ?, 1)`)
    .run('GULF500', 'flat', 50000, 500);
}
seed();

function inr(paise) {
  return (Number(paise) / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
}

function publicCourse(row) {
  if (!row) return null;
  const list = row.discount_paise || 0;
  const base = Math.max(0, row.price_paise - list);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    level: row.level,
    duration_hours: row.duration_hours,
    category_id: row.category_id,
    price_paise: row.price_paise,
    discount_paise: list,
    base_paise: base,
    currency: row.currency,
    gst_percent: row.gst_percent,
    price_label: inr(base),
    mrp_label: list ? inr(row.price_paise) : null,
  };
}

function priceBreakdown(course, coupon) {
  let discount = course.discount_paise || 0;
  let couponDiscount = 0;
  const afterList = Math.max(0, course.price_paise - discount);
  if (coupon && coupon.active) {
    if (coupon.discount_type === 'percent') {
      couponDiscount = Math.round(afterList * (coupon.discount_value / 100));
    } else {
      couponDiscount = Math.min(afterList, coupon.discount_value);
    }
  }
  const taxable = Math.max(0, afterList - couponDiscount);
  const gst = Math.round(taxable * ((course.gst_percent || 18) / 100));
  const total = taxable + gst;
  return {
    mrp_paise: course.price_paise,
    list_discount_paise: discount,
    coupon_discount_paise: couponDiscount,
    taxable_paise: taxable,
    gst_paise: gst,
    total_paise: total,
    gst_percent: course.gst_percent || 18,
    labels: {
      mrp: inr(course.price_paise),
      list_discount: inr(discount),
      coupon: inr(couponDiscount),
      taxable: inr(taxable),
      gst: inr(gst),
      total: inr(total),
    },
  };
}



export function createCoursesRouter({ requireAuth }) {
  const router = Router();

  router.get('/catalog', (_req, res) => {
    const categories = db.prepare('SELECT * FROM course_categories ORDER BY id').all();
    const courses = db.prepare(`SELECT * FROM courses WHERE status = 'published' ORDER BY id`).all().map(publicCourse);
    res.json({ categories, courses });
  });

  router.get('/by-slug/:slug', (req, res) => {
    const row = db.prepare(`SELECT * FROM courses WHERE slug = ? AND status = 'published'`).get(req.params.slug);
    if (!row) return res.status(404).json({ error: 'Course not found.' });
    res.json({ course: publicCourse(row) });
  });

  router.post('/eligibility-check', requireAuth, (req, res) => {
    const { course_id, experience_years, english_level, target_country } = req.body || {};
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(course_id);
    if (!course) return res.status(404).json({ error: 'Course not found.' });
    const years = Number(experience_years) || 0;
    const eng = String(english_level || 'beginner').toLowerCase();
    let eligible = true;
    let notes = [];
    if (course.slug.includes('prometric') && years < 1) {
      eligible = false;
      notes.push('Prometric prep is most useful after at least one year of clinical exposure.');
    }
    if (course.slug.includes('oet') && eng === 'none') {
      notes.push('Start with foundational English before OET intensity.');
    }
    if (!target_country) notes.push('Select a destination country to refine recommendations.');
    res.json({
      course: publicCourse(course),
      eligible,
      recommendation: eligible
        ? `You can proceed with ${course.title}. A counsellor can still refine your pathway.`
        : `Consider a foundation track before ${course.title}.`,
      notes,
      next: eligible ? `/checkout?course=${course.slug}` : '/services/counselling',
    });
  });

  router.post('/coupon/validate', (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const courseId = req.body?.course_id;
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId);
    if (!course) return res.status(404).json({ error: 'Course not found.' });
    const coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').get(code);
    if (!coupon) return res.status(400).json({ error: 'Invalid coupon code.' });
    if (coupon.max_uses != null && coupon.used_count >= coupon.max_uses) {
      return res.status(400).json({ error: 'Coupon usage limit reached.' });
    }
    res.json({ ok: true, coupon: { code: coupon.code, discount_type: coupon.discount_type, discount_value: coupon.discount_value }, breakdown: priceBreakdown(course, coupon) });
  });

  router.post('/checkout/quote', (req, res) => {
    const course = db.prepare('SELECT * FROM courses WHERE id = ? OR slug = ?').get(req.body?.course_id, req.body?.slug);
    if (!course) return res.status(404).json({ error: 'Course not found.' });
    let coupon = null;
    if (req.body?.coupon) {
      coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').get(String(req.body.coupon).toUpperCase());
    }
    res.json({ course: publicCourse(course), breakdown: priceBreakdown(course, coupon), coupon: coupon ? coupon.code : null });
  });

  router.post('/checkout/pay', requireAuth, (req, res) => {
    try {
      const { slug, coupon: couponCode, billing, method } = req.body || {};
      const course = db.prepare('SELECT * FROM courses WHERE slug = ?').get(slug);
      if (!course) return res.status(404).json({ error: 'Course not found.' });
      let coupon = null;
      if (couponCode) {
        coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').get(String(couponCode).toUpperCase());
        if (!coupon) return res.status(400).json({ error: 'Invalid coupon.' });
      }
      const breakdown = priceBreakdown(course, coupon);
      const name = billing?.name || req.user.name || 'Student';
      const email = billing?.email || req.user.email || '';
      if (!name || !email) return res.status(400).json({ error: 'Billing name and email required.' });

      // Simulated gateway (Razorpay-ready via PAYMENT_GATEWAY=razorpay later)
      const fail = method === 'fail_test';
      const status = fail ? 'failed' : 'paid';
      const invoiceNo = status === 'paid' ? `IC-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}` : null;

      let enrollmentId = null;
      if (status === 'paid') {
        try {
          const info = db.prepare(`
            INSERT INTO enrollments (candidate_id, course_id, status) VALUES (?, ?, 'active')
          `).run(req.user.id, course.id);
          enrollmentId = info.lastInsertRowid;
        } catch {
          const existing = db.prepare('SELECT id FROM enrollments WHERE candidate_id = ? AND course_id = ?').get(req.user.id, course.id);
          enrollmentId = existing?.id;
          db.prepare(`UPDATE enrollments SET status = 'active' WHERE id = ?`).run(enrollmentId);
        }
        if (coupon) {
          db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').run(coupon.id);
        }
      }

      const payInfo = db.prepare(`
        INSERT INTO payments
          (candidate_id, enrollment_id, course_id, amount_paise, gst_paise, discount_paise, coupon_code, status, billing_json, invoice_no, paid_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        req.user.id,
        enrollmentId,
        course.id,
        breakdown.total_paise,
        breakdown.gst_paise,
        breakdown.list_discount_paise + breakdown.coupon_discount_paise,
        coupon?.code || null,
        status,
        JSON.stringify({ ...billing, method: method || 'upi' }),
        invoiceNo,
        status === 'paid' ? new Date().toISOString() : null
      );

      // Write invoice HTML for download
      let invoiceUrl = null;
      if (status === 'paid') {
        const invDir = join(__dirname, '..', '..', 'uploads', 'invoices');
        if (!existsSync(invDir)) mkdirSync(invDir, { recursive: true });
        const file = `${invoiceNo}.html`;
        const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Invoice ${invoiceNo}</title>
<style>body{font-family:system-ui;max-width:640px;margin:40px auto;color:#253150}h1{font-size:22px}.row{display:flex;justify-content:space-between;margin:8px 0;border-bottom:1px solid #eee;padding-bottom:6px}</style></head>
<body>
<h1>IndusCadre Invoice</h1>
<p><strong>${invoiceNo}</strong></p>
<p>Billed to: ${name}<br>${email}<br>${billing?.address || ''}</p>
<div class="row"><span>${course.title}</span><span>${breakdown.labels.taxable}</span></div>
<div class="row"><span>GST (${breakdown.gst_percent}%)</span><span>${breakdown.labels.gst}</span></div>
<div class="row"><strong>Total paid</strong><strong>${breakdown.labels.total}</strong></div>
<p style="margin-top:24px;font-size:13px;color:#666">Thank you for enrolling. This is your payment receipt.</p>
</body></html>`;
        writeFileSync(join(invDir, file), html, 'utf8');
        invoiceUrl = `/uploads/invoices/${file}`;
      }

      res.json({
        ok: status === 'paid',
        status,
        payment_id: payInfo.lastInsertRowid,
        invoice_no: invoiceNo,
        invoice_url: invoiceUrl,
        breakdown,
        course: publicCourse(course),
        redirect: status === 'paid' ? `/checkout/success?invoice=${invoiceNo}` : '/checkout/failed',
      });
    } catch (err) {
      console.error('[courses] pay', err);
      res.status(500).json({ error: err.message || 'Payment failed.' });
    }
  });

  router.get('/my-enrollments', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT e.*, c.title, c.slug FROM enrollments e
      JOIN courses c ON c.id = e.course_id
      WHERE e.candidate_id = ? ORDER BY e.id DESC
    `).all(req.user.id);
    res.json({ enrollments: rows });
  });

  return router;
}

export { db as coursesDb, publicCourse, priceBreakdown };
