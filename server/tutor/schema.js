/**
 * AI Language Tutor — SQLite schema (extends IndusCadre stack).
 */
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.TUTOR_DATABASE_URL?.replace(/^file:/, '')
  || join(__dirname, '..', 'tutor.db');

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
CREATE TABLE IF NOT EXISTS tutor_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER NOT NULL UNIQUE,
  name TEXT,
  native_language TEXT NOT NULL,
  learning_language TEXT NOT NULL,
  occupation TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'beginner',
  daily_goal_min INTEGER NOT NULL DEFAULT 20,
  assessment_json TEXT,
  roadmap_json TEXT,
  weak_vocab TEXT,
  strong_vocab TEXT,
  grammar_notes TEXT,
  pronunciation_notes TEXT,
  xp INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  last_study_date TEXT,
  speaking_score REAL DEFAULT 0,
  listening_score REAL DEFAULT 0,
  vocabulary_score REAL DEFAULT 0,
  grammar_score REAL DEFAULT 0,
  confidence_score REAL DEFAULT 0,
  onboarding_done INTEGER NOT NULL DEFAULT 0,
  assessment_done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tutor_lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  lesson_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  title_native TEXT,
  focus TEXT,
  status TEXT NOT NULL DEFAULT 'locked',
  content_json TEXT,
  completed_at TEXT,
  UNIQUE(profile_id, lesson_order)
);

CREATE TABLE IF NOT EXISTS tutor_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  phase TEXT,
  meta_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tutor_vocab (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  transliteration TEXT,
  meaning_native TEXT,
  meaning_en TEXT,
  mastery INTEGER NOT NULL DEFAULT 0,
  times_practiced INTEGER NOT NULL DEFAULT 0,
  last_practiced TEXT,
  UNIQUE(profile_id, term)
);

CREATE TABLE IF NOT EXISTS tutor_pronunciation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  phrase TEXT,
  transcript TEXT,
  overall REAL,
  fluency REAL,
  confidence REAL,
  accuracy REAL,
  feedback_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tutor_achievements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  earned_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(profile_id, code)
);

CREATE TABLE IF NOT EXISTS tutor_daily (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  study_date TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  xp_earned INTEGER NOT NULL DEFAULT 0,
  lessons_done INTEGER NOT NULL DEFAULT 0,
  UNIQUE(profile_id, study_date)
);

CREATE INDEX IF NOT EXISTS idx_tutor_msg ON tutor_messages(profile_id, id);
CREATE INDEX IF NOT EXISTS idx_tutor_lessons ON tutor_lessons(profile_id, lesson_order);
`);

export default db;
export { dbPath };

export const NATIVE_LANGUAGES = [
  'Hindi', 'Urdu', 'Punjabi', 'Bengali', 'Tamil', 'Telugu',
  'Malayalam', 'Nepali', 'Sinhala', 'English',
];

export const LEARNING_LANGUAGES = [
  'Saudi Arabic', 'UAE Arabic', 'Qatari Arabic', 'Kuwaiti Arabic',
  'Omani Arabic', 'Bahraini Arabic', 'English',
];

export const OCCUPATIONS = [
  'Construction Worker', 'Driver', 'Delivery Boy', 'Electrician', 'Plumber',
  'Nurse', 'Hotel Staff', 'Receptionist', 'Office Employee', 'Sales Executive',
  'Security Guard', 'General Conversation',
];

export const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];
export const GOALS = [10, 20, 30, 45, 60];
