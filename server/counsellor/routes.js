/**
 * AI Career Counsellor — floating Ask AI backend.
 */
import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync } from 'fs';
import { geminiConfigured } from '../gemini.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.COUNSELLOR_DATABASE_URL?.replace(/^file:/, '')
  || join(__dirname, '..', 'counsellor.db');
if (!existsSync(dirname(dbPath))) mkdirSync(dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL');
const _prepare = db.prepare.bind(db);
db.prepare = (sql) => {
  const stmt = _prepare(sql);
  return {
    run(...p) { const i = stmt.run(...p); return { changes: i.changes, lastInsertRowid: i.lastInsertRowid }; },
    get(...p) { return stmt.get(...p); },
    all(...p) { return stmt.all(...p); },
  };
};
db.exec(`
CREATE TABLE IF NOT EXISTS counsellor_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER,
  guest_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS counsellor_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

const MODEL = () => process.env.GEMINI_MODEL || 'gemini-2.0-flash';

async function askGemini(history, userMsg, lang) {
  if (!geminiConfigured()) return null;
  const system = `You are IndusCadre Ask AI — a calm career counsellor for Indian healthcare professionals seeking Gulf licences and jobs.
Help with: choosing country, profession fit, eligibility, courses, visa overview, language prep, mock tests, and next steps.
Be concise, professional, never use urgency marketing (no "hurry", "limited seats").
Reply primarily in ${lang || 'English'}.
Never invent official regulator decisions — give guidance and recommend the free eligibility check when unsure.`;
  const hist = (history || []).slice(-12).map((m) => `${m.role}: ${m.content}`).join('\n');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent?key=${process.env.GEMINI_API_KEY}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: `History:\n${hist}\n\nUser: ${userMsg}` }] }],
        generationConfig: { temperature: 0.45 },
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch (e) {
    console.warn('[counsellor]', e.message);
    return null;
  }
}

function fallback(msg) {
  const m = String(msg || '').toLowerCase();
  if (m.includes('course') || m.includes('oet') || m.includes('arabic')) {
    return 'Browse Courses for OET English, Gulf Arabic, and Prometric prep. Use Check Eligibility on a course card, then Enroll when ready. I can also open Free Guided Counselling if you want a human path review.';
  }
  if (m.includes('eligible') || m.includes('eligibility')) {
    return 'Start with our free Eligibility check (Sign up → Check Eligibility). It maps age, experience, and destination. Degree year is collected for counselling, not as a hard pass/fail.';
  }
  if (m.includes('country') || m.includes('uae') || m.includes('qatar') || m.includes('saudi')) {
    return 'Open Countries to compare regulators (DHP, DHA/MOHAP/DOH, SCFHS, and others). Pick a destination after you know your profession track, then run eligibility for that market.';
  }
  if (m.includes('visa')) {
    return 'Most Gulf healthcare visas are employer-sponsored after licensing and an offer. We guide licensing readiness first; visa steps follow placement. A counsellor call can walk your specific case.';
  }
  return 'I can help you choose a country, course, or profession path. Try asking: “Which course for nurses going to Qatar?” or “Am I ready for Prometric?” You can also book Free Guided Counselling.';
}

export function createCounsellorRouter({ optionalAuth }) {
  const router = Router();

  router.post('/chat', optionalAuth || ((req, _res, next) => next()), async (req, res) => {
    try {
      const message = String(req.body?.message || '').trim();
      if (!message) return res.status(400).json({ error: 'Message required.' });
      const lang = req.body?.lang || 'English';
      let sessionId = req.body?.session_id;
      if (!sessionId) {
        const info = db.prepare(
          'INSERT INTO counsellor_sessions (candidate_id, guest_key) VALUES (?, ?)'
        ).run(req.user?.id || null, req.body?.guest_key || null);
        sessionId = info.lastInsertRowid;
      }
      db.prepare('INSERT INTO counsellor_messages (session_id, role, content) VALUES (?, ?, ?)')
        .run(sessionId, 'user', message);
      const history = db.prepare(
        'SELECT role, content FROM counsellor_messages WHERE session_id = ? ORDER BY id DESC LIMIT 16'
      ).all(sessionId).reverse();
      let reply = await askGemini(history, message, lang);
      if (!reply) reply = fallback(message);
      db.prepare('INSERT INTO counsellor_messages (session_id, role, content) VALUES (?, ?, ?)')
        .run(sessionId, 'assistant', reply);
      res.json({ ok: true, session_id: sessionId, reply });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Counsellor unavailable.' });
    }
  });

  return router;
}
