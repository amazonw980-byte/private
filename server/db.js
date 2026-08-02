// ---------------------------------------------------------------------------
// Database setup — Node built-in SQLite (no native compile needed)
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(join(__dirname, 'induscadre.db'));
db.exec('PRAGMA journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS candidates (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    phone            TEXT UNIQUE,
    email            TEXT UNIQUE,
    name             TEXT,
    age              INTEGER,
    degree_year      TEXT,
    target_country   TEXT,
    work_experience  TEXT,
    profession       TEXT,
    resume_url       TEXT,
    marksheet_url    TEXT,
    resume_text      TEXT,
    phone_verified   INTEGER NOT NULL DEFAULT 0,
    email_verified   INTEGER NOT NULL DEFAULT 0,
    onboarding_done  INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    last_login_at    TEXT
  );

  CREATE TABLE IF NOT EXISTS otp_codes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    channel     TEXT NOT NULL DEFAULT 'phone',
    contact     TEXT,
    phone       TEXT,
    code_hash   TEXT NOT NULL,
    purpose     TEXT NOT NULL DEFAULT 'login',
    attempts    INTEGER NOT NULL DEFAULT 0,
    consumed    INTEGER NOT NULL DEFAULT 0,
    expires_at  TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS eligibility_submissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id    INTEGER,
    country         TEXT,
    profession      TEXT,
    institution     TEXT,
    course_mode     TEXT,
    course_years    TEXT,
    experience      TEXT,
    readiness_score INTEGER,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS counselling_responses (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id   INTEGER,
    journey_stage  TEXT,
    profession     TEXT,
    english_status TEXT,
    destination    TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS leads (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL DEFAULT 'candidate',
    name        TEXT,
    contact     TEXT,
    profession  TEXT,
    message     TEXT,
    source      TEXT,
    status      TEXT NOT NULL DEFAULT 'new',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS eligibility_reports (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id  INTEGER NOT NULL,
    report_json   TEXT NOT NULL,
    sent_whatsapp INTEGER NOT NULL DEFAULT 0,
    sent_email    INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS pre_eligibility_checks (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name        TEXT,
    age              INTEGER,
    degree_year      TEXT,
    target_country   TEXT,
    work_experience  TEXT,
    profession       TEXT,
    eligible         INTEGER NOT NULL,
    reasons_json     TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

function tableCols(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

const candidateCols = tableCols('candidates');
function addCol(name, ddl) {
  if (!candidateCols.includes(name)) {
    try { db.exec(`ALTER TABLE candidates ADD COLUMN ${ddl}`); } catch { /* ignore */ }
  }
}
addCol('age', 'age INTEGER');
addCol('degree_year', 'degree_year TEXT');
addCol('target_country', 'target_country TEXT');
addCol('work_experience', 'work_experience TEXT');
addCol('profession', 'profession TEXT');
addCol('resume_url', 'resume_url TEXT');
addCol('marksheet_url', 'marksheet_url TEXT');
addCol('resume_text', 'resume_text TEXT');
addCol('phone_verified', 'phone_verified INTEGER NOT NULL DEFAULT 0');
addCol('email_verified', 'email_verified INTEGER NOT NULL DEFAULT 0');
addCol('onboarding_done', 'onboarding_done INTEGER NOT NULL DEFAULT 0');
addCol('email', 'email TEXT');

const otpCols = tableCols('otp_codes');
if (!otpCols.includes('channel')) {
  try { db.exec(`ALTER TABLE otp_codes ADD COLUMN channel TEXT NOT NULL DEFAULT 'phone'`); } catch { /* ignore */ }
}
if (!otpCols.includes('contact')) {
  try { db.exec(`ALTER TABLE otp_codes ADD COLUMN contact TEXT`); } catch { /* ignore */ }
}
if (!otpCols.includes('purpose')) {
  try { db.exec(`ALTER TABLE otp_codes ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login'`); } catch { /* ignore */ }
}

/**
 * Thin wrapper so call sites can keep better-sqlite3-style prepare().run/.get/.all
 * and still work with node:sqlite StatementSync (which returns { changes, lastInsertRowid }).
 */
const _prepare = db.prepare.bind(db);
db.prepare = (sql) => {
  const stmt = _prepare(sql);
  return {
    run(...params) {
      const info = stmt.run(...params);
      return {
        changes: info.changes,
        lastInsertRowid: info.lastInsertRowid,
      };
    },
    get(...params) {
      return stmt.get(...params);
    },
    all(...params) {
      return stmt.all(...params);
    },
  };
};

export default db;
