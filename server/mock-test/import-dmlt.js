/**
 * Import DMLT / Radiology question bank from local JSON (no Gemini API).
 * Source: DMLT Questions With Answers.xlsx
 */
import { readFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import db from './schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, 'data', 'dmlt-bank.json');

const INSTRUCTIONS = [
  'This is a computer-based mock examination for DMLT / laboratory and radiology technical preparation.',
  'Questions are loaded from an offline question bank (no AI generation required).',
  'Navigate freely, mark for review, and submit before time expires.',
  'This is a preparation tool only — not an official licensing exam.',
].join('\n\n');

function ensureCountry(name, code) {
  const row = db.prepare('SELECT * FROM mt_countries WHERE code = ?').get(code);
  if (row) return row.id;
  return db.prepare('INSERT INTO mt_countries (name, code) VALUES (?, ?)').run(name, code).lastInsertRowid;
}

function ensureProfession(countryId, name, description) {
  const row = db.prepare(
    'SELECT * FROM mt_professions WHERE country_id = ? AND name = ?'
  ).get(countryId, name);
  if (row) return row.id;
  return db.prepare(
    'INSERT INTO mt_professions (country_id, name, description) VALUES (?, ?, ?)'
  ).run(countryId, name, description).lastInsertRowid;
}

function ensureJobRole(professionId, name, description) {
  const row = db.prepare(
    'SELECT * FROM mt_job_roles WHERE profession_id = ? AND name = ?'
  ).get(professionId, name);
  if (row) return row.id;
  return db.prepare(
    'INSERT INTO mt_job_roles (profession_id, name, description, required_skills) VALUES (?, ?, ?, ?)'
  ).run(professionId, name, description, 'lab,radiology,dmlt').lastInsertRowid;
}

function wipeExamQuestions(examId) {
  const qs = db.prepare('SELECT id FROM mt_questions WHERE exam_id = ?').all(examId);
  for (const q of qs) {
    db.prepare('DELETE FROM mt_question_options WHERE question_id = ?').run(q.id);
  }
  db.prepare('DELETE FROM mt_questions WHERE exam_id = ?').run(examId);
}

function createOrReplaceExam({
  slug, name, description, countryId, professionId, jobRoleId, certification, duration, pass,
}) {
  let exam = db.prepare('SELECT * FROM mt_exams WHERE slug = ?').get(slug);
  if (exam) {
    wipeExamQuestions(exam.id);
    db.prepare(`
      UPDATE mt_exams SET name=?, description=?, country_id=?, profession_id=?, job_role_id=?,
        certification=?, default_duration_min=?, passing_percent=?, instructions=?, status='active',
        updated_at=datetime('now')
      WHERE id=?
    `).run(name, description, countryId, professionId, jobRoleId, certification, duration, pass, INSTRUCTIONS, exam.id);
    return exam.id;
  }
  return db.prepare(`
    INSERT INTO mt_exams
      (name, slug, description, country_id, profession_id, job_role_id, certification,
       default_duration_min, passing_percent, negative_marking, calculator_type,
       fullscreen_required, max_integrity_warnings, instructions, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'basic', 1, 3, ?, 'active')
  `).run(
    name, slug, description, countryId, professionId, jobRoleId, certification,
    duration, pass, INSTRUCTIONS
  ).lastInsertRowid;
}

function ensureSubject(examId, name, sortOrder) {
  const row = db.prepare(
    'SELECT * FROM mt_subjects WHERE exam_id = ? AND name = ?'
  ).get(examId, name);
  if (row) return row.id;
  return db.prepare(
    'INSERT INTO mt_subjects (exam_id, name, description, sort_order) VALUES (?, ?, ?, ?)'
  ).run(examId, name, name, sortOrder).lastInsertRowid;
}

function ensureTopic(subjectId, name) {
  const row = db.prepare(
    'SELECT * FROM mt_topics WHERE subject_id = ? AND name = ?'
  ).get(subjectId, name);
  if (row) return row.id;
  return db.prepare(
    'INSERT INTO mt_topics (subject_id, name, weightage) VALUES (?, ?, 1)'
  ).run(subjectId, name).lastInsertRowid;
}

function ensureTemplate(examId, name, duration, total) {
  const existing = db.prepare(
    'SELECT * FROM mt_templates WHERE exam_id = ? AND name = ?'
  ).get(examId, name);
  if (existing) {
    db.prepare(`
      UPDATE mt_templates SET duration_min=?, total_questions=?, status='active' WHERE id=?
    `).run(duration, total, existing.id);
    return existing.id;
  }
  return db.prepare(`
    INSERT INTO mt_templates
      (exam_id, name, duration_min, total_questions, difficulty_dist, subject_dist,
       marks_per_q, negative_marks, randomize_questions, randomize_options, test_type, status)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0.25, 1, 1, 'full', 'active')
  `).run(
    examId, name, duration, total,
    JSON.stringify({ easy: 0.3, medium: 0.5, hard: 0.2 }),
    JSON.stringify({})
  ).lastInsertRowid;
}

export function importDmltBank({ force = false } = {}) {
  if (!existsSync(DATA)) {
    console.warn('[mock-test] DMLT bank JSON missing at', DATA);
    return { imported: false, reason: 'missing_file' };
  }

  const already = db.prepare(
    `SELECT id FROM mt_exams WHERE slug IN ('gulf-dmlt-lab-mock', 'gulf-radiology-tech-mock')`
  ).all();
  if (already.length >= 2 && !force) {
    const qCount = db.prepare(`
      SELECT COUNT(*) AS c FROM mt_questions
      WHERE exam_id IN (SELECT id FROM mt_exams WHERE slug IN ('gulf-dmlt-lab-mock','gulf-radiology-tech-mock'))
        AND active = 1
    `).get().c;
    if (qCount > 0) return { imported: false, reason: 'already_present', questions: qCount };
  }

  const payload = JSON.parse(readFileSync(DATA, 'utf8'));
  const questions = payload.questions || [];
  if (!questions.length) return { imported: false, reason: 'empty' };

  const countryId = ensureCountry('Qatar', 'QA');
  // also ensure UAE entry exists for filters
  ensureCountry('United Arab Emirates', 'AE');
  ensureCountry('Saudi Arabia', 'SA');

  const profId = ensureProfession(
    countryId,
    'Allied Health',
    'DMLT, laboratory and radiology technical pathways'
  );
  const roleLab = ensureJobRole(profId, 'DMLT / Lab Technician', 'Medical laboratory technology');
  const roleRad = ensureJobRole(profId, 'Radiology Technician', 'Radiology technical operations');

  const dmltQs = questions.filter((q) => /dmlt/i.test(q.subject || ''));
  const radQs = questions.filter((q) => /radiology/i.test(q.subject || ''));

  const examDmlt = createOrReplaceExam({
    slug: 'gulf-dmlt-lab-mock',
    name: 'DMLT / Lab Technician Mock',
    description: 'Offline question bank for DMLT and medical laboratory topics. No AI required.',
    countryId,
    professionId: profId,
    jobRoleId: roleLab,
    certification: 'DMLT / Lab Tech prep',
    duration: 45,
    pass: 55,
  });
  const examRad = createOrReplaceExam({
    slug: 'gulf-radiology-tech-mock',
    name: 'Radiology Technical Mock',
    description: 'Offline radiology technical question bank for Gulf allied-health prep. No AI required.',
    countryId,
    professionId: profId,
    jobRoleId: roleRad,
    certification: 'Radiology Tech prep',
    duration: 60,
    pass: 55,
  });

  const subDmlt = ensureSubject(examDmlt, 'DMLT / Laboratory', 1);
  const topicDmlt = ensureTopic(subDmlt, 'General DMLT');
  const subRad = ensureSubject(examRad, 'Radiology Technical', 1);
  const topicRad = ensureTopic(subRad, 'Radiology Basics');

  const insertQ = db.prepare(`
    INSERT INTO mt_questions
      (exam_id, subject_id, topic_id, question_type, question_text, explanation, difficulty,
       marks, negative_marks, source_type, source_year, is_previous_year, review_status, active,
       country, profession, job_role, is_ai_generated)
    VALUES (?, ?, ?, 'single_choice', ?, ?, ?, 1, 0.25, 'import', 'bank', 1, 'approved', 1, ?, ?, ?, 0)
  `);
  const insertOpt = db.prepare(`
    INSERT INTO mt_question_options (question_id, option_label, option_text, is_correct, display_order)
    VALUES (?, ?, ?, ?, ?)
  `);

  let n = 0;
  function addAll(list, examId, subjectId, topicId, profession, role) {
    for (const q of list) {
      const qid = insertQ.run(
        examId, subjectId, topicId,
        q.questionText,
        q.explanation || '',
        q.difficulty || 'medium',
        'Qatar',
        profession,
        role
      ).lastInsertRowid;
      (q.options || []).forEach((o, i) => {
        insertOpt.run(qid, o.label || String.fromCharCode(65 + i), o.text, o.isCorrect ? 1 : 0, i);
      });
      n += 1;
    }
  }

  addAll(dmltQs, examDmlt, subDmlt, topicDmlt, 'Allied Health', 'DMLT / Lab Technician');
  addAll(radQs, examRad, subRad, topicRad, 'Allied Health', 'Radiology Technician');

  ensureTemplate(examDmlt, 'DMLT Full Mock', 45, Math.min(40, Math.max(10, dmltQs.length)));
  ensureTemplate(examDmlt, 'DMLT Practice (10 Q)', 15, Math.min(10, dmltQs.length));
  ensureTemplate(examRad, 'Radiology Full Mock', 60, Math.min(50, Math.max(10, radQs.length)));
  ensureTemplate(examRad, 'Radiology Practice (15 Q)', 20, Math.min(15, radQs.length));

  console.log(`[mock-test] Imported DMLT bank: ${dmltQs.length} lab + ${radQs.length} radiology = ${n} questions`);
  return {
    imported: true,
    questions: n,
    dmlt: dmltQs.length,
    radiology: radQs.length,
    exams: ['gulf-dmlt-lab-mock', 'gulf-radiology-tech-mock'],
  };
}

// CLI: node server/mock-test/import-dmlt.js [--force]
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('import-dmlt.js')) {
  const force = process.argv.includes('--force');
  console.log(importDmltBank({ force }));
}
