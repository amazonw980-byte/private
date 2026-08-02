/**
 * Mock-test SQLite schema (separate file from main IndusCadre DB).
 * Uses Node built-in node:sqlite — no Prisma required.
 */
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.MOCK_TEST_DATABASE_URL?.replace(/^file:/, '')
  || join(__dirname, '..', 'mock-test.db');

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
CREATE TABLE IF NOT EXISTS mt_countries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS mt_professions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country_id INTEGER REFERENCES mt_countries(id),
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS mt_job_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profession_id INTEGER NOT NULL REFERENCES mt_professions(id),
  name TEXT NOT NULL,
  description TEXT,
  required_skills TEXT,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS mt_exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  country_id INTEGER REFERENCES mt_countries(id),
  profession_id INTEGER REFERENCES mt_professions(id),
  job_role_id INTEGER REFERENCES mt_job_roles(id),
  certification TEXT,
  default_duration_min INTEGER NOT NULL DEFAULT 60,
  passing_percent REAL NOT NULL DEFAULT 60,
  negative_marking INTEGER NOT NULL DEFAULT 1,
  calculator_type TEXT NOT NULL DEFAULT 'basic',
  fullscreen_required INTEGER NOT NULL DEFAULT 1,
  max_integrity_warnings INTEGER NOT NULL DEFAULT 3,
  instructions TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mt_subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES mt_exams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mt_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_id INTEGER NOT NULL REFERENCES mt_subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  weightage REAL NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS mt_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES mt_exams(id),
  subject_id INTEGER REFERENCES mt_subjects(id),
  topic_id INTEGER REFERENCES mt_topics(id),
  question_type TEXT NOT NULL DEFAULT 'single_choice',
  question_text TEXT NOT NULL,
  explanation TEXT,
  difficulty TEXT NOT NULL DEFAULT 'medium',
  marks REAL NOT NULL DEFAULT 1,
  negative_marks REAL NOT NULL DEFAULT 0.25,
  source_type TEXT,
  source_year TEXT,
  source_exam TEXT,
  country TEXT,
  profession TEXT,
  job_role TEXT,
  is_previous_year INTEGER NOT NULL DEFAULT 0,
  is_ai_generated INTEGER NOT NULL DEFAULT 0,
  ai_metadata TEXT,
  review_status TEXT NOT NULL DEFAULT 'approved',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mt_question_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES mt_questions(id) ON DELETE CASCADE,
  option_label TEXT NOT NULL,
  option_text TEXT NOT NULL,
  is_correct INTEGER NOT NULL DEFAULT 0,
  display_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mt_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES mt_exams(id),
  name TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 60,
  total_questions INTEGER NOT NULL DEFAULT 20,
  difficulty_dist TEXT,
  subject_dist TEXT,
  topic_dist TEXT,
  marks_per_q REAL NOT NULL DEFAULT 1,
  negative_marks REAL NOT NULL DEFAULT 0.25,
  randomize_questions INTEGER NOT NULL DEFAULT 1,
  randomize_options INTEGER NOT NULL DEFAULT 1,
  test_type TEXT NOT NULL DEFAULT 'full',
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS mt_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER NOT NULL,
  exam_id INTEGER NOT NULL REFERENCES mt_exams(id),
  template_id INTEGER REFERENCES mt_templates(id),
  mode TEXT NOT NULL DEFAULT 'mock',
  status TEXT NOT NULL DEFAULT 'created',
  start_time TEXT,
  end_time TEXT,
  expiry_time TEXT,
  duration_sec INTEGER,
  submission_type TEXT,
  submission_reason TEXT,
  score REAL,
  max_score REAL,
  percentage REAL,
  passed INTEGER,
  total_questions INTEGER,
  attempted_count INTEGER,
  unattempted_count INTEGER,
  correct_count INTEGER,
  incorrect_count INTEGER,
  review_count INTEGER,
  warning_count INTEGER NOT NULL DEFAULT 0,
  active_session_id TEXT,
  idempotency_key TEXT UNIQUE,
  config_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mt_attempt_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES mt_attempts(id) ON DELETE CASCADE,
  original_question_id INTEGER,
  question_snapshot TEXT NOT NULL,
  options_snapshot TEXT NOT NULL,
  correct_snapshot TEXT NOT NULL,
  explanation_snapshot TEXT,
  question_order INTEGER NOT NULL,
  section_order INTEGER NOT NULL DEFAULT 0,
  marks REAL NOT NULL DEFAULT 1,
  negative_marks REAL NOT NULL DEFAULT 0,
  subject_name TEXT,
  topic_name TEXT,
  difficulty TEXT,
  question_type TEXT
);

CREATE TABLE IF NOT EXISTS mt_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_question_id INTEGER NOT NULL UNIQUE REFERENCES mt_attempt_questions(id) ON DELETE CASCADE,
  selected_answer TEXT,
  text_answer TEXT,
  is_correct INTEGER,
  marks_awarded REAL,
  is_marked_review INTEGER NOT NULL DEFAULT 0,
  visited INTEGER NOT NULL DEFAULT 0,
  first_answered_at TEXT,
  last_updated_at TEXT,
  time_spent_sec INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mt_integrity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES mt_attempts(id) ON DELETE CASCADE,
  candidate_id INTEGER,
  event_type TEXT NOT NULL,
  warning_number INTEGER,
  question_number INTEGER,
  event_timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  metadata TEXT,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS mt_ai_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  exam_id INTEGER,
  prompt TEXT,
  model TEXT,
  requested_count INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  raw_response TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS mt_question_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER,
  attempt_id INTEGER,
  candidate_id INTEGER,
  reason TEXT,
  comments TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  admin_response TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mt_bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER NOT NULL,
  exam_id INTEGER,
  question_id INTEGER,
  template_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(candidate_id, exam_id, template_id)
);

CREATE TABLE IF NOT EXISTS mt_import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  filename TEXT,
  status TEXT,
  total_rows INTEGER,
  imported_rows INTEGER,
  error_report TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mt_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id INTEGER,
  before_data TEXT,
  after_data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mt_q_exam ON mt_questions(exam_id, active, review_status);
CREATE INDEX IF NOT EXISTS idx_mt_attempts_cand ON mt_attempts(candidate_id, status);
CREATE INDEX IF NOT EXISTS idx_mt_aq_attempt ON mt_attempt_questions(attempt_id);
CREATE INDEX IF NOT EXISTS idx_mt_integrity_attempt ON mt_integrity_events(attempt_id);
`);

export default db;
export { dbPath };
