/**
 * Mock-test API routes — Express Router.
 * Auth: Bearer JWT from main IndusCadre candidates.
 */
import { Router } from 'express';
import { randomUUID } from 'crypto';
import db from './schema.js';
import { seedMockTestIfEmpty } from './seed.js';
import { importDmltBank } from './import-dmlt.js';
import { generateAttemptQuestions, toCandidateQuestion } from './generator.js';
import { scoreAttempt, gradeAnswer } from './scoring.js';
import { generateQuestionsWithGemini } from './gemini-q.js';

seedMockTestIfEmpty();
try {
  importDmltBank();
} catch (err) {
  console.warn('[mock-test] DMLT import skipped:', err.message);
}

export function createMockTestRouter({ requireAuth, requireAdmin, optionalAuth }) {
  const router = Router();

  // ---------- catalog ----------
  router.get('/meta', (_req, res) => {
    res.json({
      countries: db.prepare('SELECT * FROM mt_countries WHERE status = ?').all('active'),
      professions: db.prepare('SELECT * FROM mt_professions WHERE status = ?').all('active'),
      jobRoles: db.prepare('SELECT * FROM mt_job_roles WHERE status = ?').all('active'),
      difficulties: ['easy', 'medium', 'hard'],
      testTypes: ['full', 'sectional', 'practice'],
      questionCounts: [5, 10, 15, 20, 30, 50],
      durations: [15, 20, 30, 45, 60, 90, 120],
    });
  });

  router.get('/exams', (req, res) => {
    const { country_id, profession_id, job_role_id, q } = req.query;
    let sql = `
      SELECT e.*, c.name AS country_name, p.name AS profession_name, j.name AS job_role_name
      FROM mt_exams e
      LEFT JOIN mt_countries c ON c.id = e.country_id
      LEFT JOIN mt_professions p ON p.id = e.profession_id
      LEFT JOIN mt_job_roles j ON j.id = e.job_role_id
      WHERE e.status = 'active'
    `;
    const params = [];
    if (country_id) { sql += ' AND e.country_id = ?'; params.push(country_id); }
    if (profession_id) { sql += ' AND e.profession_id = ?'; params.push(profession_id); }
    if (job_role_id) { sql += ' AND e.job_role_id = ?'; params.push(job_role_id); }
    if (q) { sql += ' AND (e.name LIKE ? OR e.description LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
    sql += ' ORDER BY e.created_at DESC';
    const exams = db.prepare(sql).all(...params);
    const templates = db.prepare('SELECT * FROM mt_templates WHERE status = ?').all('active');
    res.json({ exams, templates });
  });

  router.get('/exams/:slug', (req, res) => {
    const exam = db.prepare(`
      SELECT e.*, c.name AS country_name, p.name AS profession_name, j.name AS job_role_name
      FROM mt_exams e
      LEFT JOIN mt_countries c ON c.id = e.country_id
      LEFT JOIN mt_professions p ON p.id = e.profession_id
      LEFT JOIN mt_job_roles j ON j.id = e.job_role_id
      WHERE e.slug = ?
    `).get(req.params.slug);
    if (!exam) return res.status(404).json({ error: 'Exam not found.' });
    const templates = db.prepare('SELECT * FROM mt_templates WHERE exam_id = ? AND status = ?').all(exam.id, 'active');
    const subjects = db.prepare('SELECT * FROM mt_subjects WHERE exam_id = ? ORDER BY sort_order').all(exam.id);
    const qCount = db.prepare(
      `SELECT COUNT(*) AS c FROM mt_questions WHERE exam_id = ? AND active = 1 AND review_status = 'approved'`
    ).get(exam.id).c;
    res.json({ exam, templates, subjects, questionBankSize: qCount });
  });

  router.get('/dashboard', requireAuth, (req, res) => {
    const cid = req.user.id;
    const attempts = db.prepare(`
      SELECT a.*, e.name AS exam_name, e.slug AS exam_slug
      FROM mt_attempts a JOIN mt_exams e ON e.id = a.exam_id
      WHERE a.candidate_id = ? ORDER BY a.created_at DESC LIMIT 50
    `).all(cid);
    const completed = attempts.filter((a) => a.status === 'submitted');
    const avg = completed.length
      ? completed.reduce((s, a) => s + (a.percentage || 0), 0) / completed.length
      : 0;
    const resumable = attempts.filter((a) => a.status === 'in_progress');
    res.json({
      summary: {
        totalAttempts: attempts.length,
        completed: completed.length,
        averagePercent: Math.round(avg * 10) / 10,
        passCount: completed.filter((a) => a.passed).length,
      },
      attempts,
      resumable,
      recommended: db.prepare(`
        SELECT e.*, c.name AS country_name FROM mt_exams e
        LEFT JOIN mt_countries c ON c.id = e.country_id
        WHERE e.status = 'active' ORDER BY e.created_at DESC LIMIT 5
      `).all(),
    });
  });

  // ---------- start attempt ----------
  router.post('/attempts', requireAuth, (req, res) => {
    try {
      const {
        exam_id, template_id, mode = 'mock',
        question_count, duration_min, difficulty,
      } = req.body || {};
      const exam = db.prepare('SELECT * FROM mt_exams WHERE id = ? AND status = ?').get(exam_id, 'active');
      if (!exam) return res.status(404).json({ error: 'Exam not found.' });

      let template = template_id
        ? db.prepare('SELECT * FROM mt_templates WHERE id = ?').get(template_id)
        : db.prepare('SELECT * FROM mt_templates WHERE exam_id = ? AND status = ? LIMIT 1').get(exam.id, 'active');

      if (!template) {
        template = {
          id: null,
          exam_id: exam.id,
          name: 'Ad-hoc',
          duration_min: duration_min || exam.default_duration_min,
          total_questions: question_count || 10,
          difficulty_dist: JSON.stringify(
            difficulty === 'easy' ? { easy: 1, medium: 0, hard: 0 }
              : difficulty === 'hard' ? { easy: 0, medium: 0, hard: 1 }
                : { easy: 0.3, medium: 0.5, hard: 0.2 }
          ),
          randomize_questions: 1,
          randomize_options: 1,
          negative_marks: 0.25,
        };
      } else {
        if (question_count) template = { ...template, total_questions: Number(question_count) };
        if (duration_min) template = { ...template, duration_min: Number(duration_min) };
      }

      const isPractice = mode === 'practice';
      const durationSec = (template.duration_min || exam.default_duration_min) * 60;
      const seed = Number((Date.now() % 1e9) ^ (req.user.id * 2654435761));
      const built = generateAttemptQuestions({ examId: exam.id, template, seed });

      const info = db.prepare(`
        INSERT INTO mt_attempts
          (candidate_id, exam_id, template_id, mode, status, duration_sec, total_questions,
           warning_count, config_json, active_session_id)
        VALUES (?, ?, ?, ?, 'created', ?, ?, 0, ?, ?)
      `).run(
        req.user.id,
        exam.id,
        template.id || null,
        isPractice ? 'practice' : 'mock',
        isPractice && !req.body.use_timer ? null : durationSec,
        built.length,
        JSON.stringify({ seed, templateName: template.name, mode }),
        randomUUID()
      );
      const attemptId = info.lastInsertRowid;

      const insQ = db.prepare(`
        INSERT INTO mt_attempt_questions
          (attempt_id, original_question_id, question_snapshot, options_snapshot, correct_snapshot,
           explanation_snapshot, question_order, section_order, marks, negative_marks,
           subject_name, topic_name, difficulty, question_type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insA = db.prepare(`
        INSERT INTO mt_answers (attempt_question_id, visited, is_marked_review)
        VALUES (?, 0, 0)
      `);

      for (const q of built) {
        const aq = insQ.run(
          attemptId, q.original_question_id, q.question_snapshot, q.options_snapshot,
          q.correct_snapshot, q.explanation_snapshot, q.question_order, q.section_order,
          q.marks, q.negative_marks, q.subject_name, q.topic_name, q.difficulty, q.question_type
        );
        insA.run(aq.lastInsertRowid);
      }

      res.json({
        ok: true,
        attemptId,
        exam: { id: exam.id, name: exam.name, slug: exam.slug },
        mode: isPractice ? 'practice' : 'mock',
        totalQuestions: built.length,
        durationSec: isPractice && !req.body.use_timer ? null : durationSec,
        fullscreenRequired: isPractice ? false : Boolean(exam.fullscreen_required),
        calculatorType: exam.calculator_type,
        maxWarnings: exam.max_integrity_warnings,
        instructions: exam.instructions,
        passingPercent: exam.passing_percent,
        negativeMarking: Boolean(exam.negative_marking),
      });
    } catch (err) {
      console.error('[mock-test] create attempt', err);
      res.status(400).json({ error: err.message || 'Could not create attempt.' });
    }
  });

  router.post('/attempts/:id/begin', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status === 'submitted') {
      return res.status(409).json({ error: 'Attempt already submitted.', resultUrl: true });
    }
    if (attempt.status === 'in_progress') {
      return res.json(buildExamPayload(attempt, req.user));
    }
    if (attempt.status !== 'created') {
      return res.status(400).json({ error: 'Attempt cannot be started.' });
    }

    const accepted = req.body?.accepted_declaration;
    if (!accepted) return res.status(400).json({ error: 'You must accept the examination declaration.' });

    const now = new Date();
    const duration = attempt.duration_sec;
    const expiry = duration
      ? new Date(now.getTime() + duration * 1000).toISOString()
      : null;
    const sessionId = randomUUID();

    db.prepare(`
      UPDATE mt_attempts SET status = 'in_progress', start_time = ?, expiry_time = ?,
        active_session_id = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(now.toISOString(), expiry, sessionId, attempt.id);

    const updated = db.prepare('SELECT * FROM mt_attempts WHERE id = ?').get(attempt.id);
    res.json(buildExamPayload(updated, req.user));
  });

  router.get('/attempts/:id', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status === 'submitted') {
      return res.json({ status: 'submitted', attemptId: attempt.id });
    }
    if (attempt.status === 'in_progress') {
      // server-side expiry check
      if (attempt.expiry_time && new Date(attempt.expiry_time) <= new Date()) {
        finalizeSubmission(attempt, 'auto', 'time_expired');
        return res.json({ status: 'submitted', attemptId: attempt.id, reason: 'time_expired' });
      }
      return res.json(buildExamPayload(attempt, req.user));
    }
    const exam = db.prepare('SELECT * FROM mt_exams WHERE id = ?').get(attempt.exam_id);
    res.json({
      status: attempt.status,
      attemptId: attempt.id,
      exam,
      totalQuestions: attempt.total_questions,
      durationSec: attempt.duration_sec,
      mode: attempt.mode,
      instructions: exam.instructions,
      calculatorType: exam.calculator_type,
      fullscreenRequired: attempt.mode === 'practice' ? false : Boolean(exam.fullscreen_required),
      maxWarnings: exam.max_integrity_warnings,
      passingPercent: exam.passing_percent,
      negativeMarking: Boolean(exam.negative_marking),
    });
  });

  router.post('/attempts/:id/answer', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status !== 'in_progress') return res.status(400).json({ error: 'Attempt is not active.' });
    if (attempt.expiry_time && new Date(attempt.expiry_time) <= new Date()) {
      finalizeSubmission(attempt, 'auto', 'time_expired');
      return res.status(409).json({ error: 'Time expired.', submitted: true });
    }

    const { attempt_question_id, selected, text, marked_review, visited, time_spent_sec, session_id } = req.body || {};
    if (attempt.active_session_id && session_id && session_id !== attempt.active_session_id) {
      return res.status(409).json({ error: 'This attempt is open in another session.' });
    }

    const aq = db.prepare(
      'SELECT * FROM mt_attempt_questions WHERE id = ? AND attempt_id = ?'
    ).get(attempt_question_id, attempt.id);
    if (!aq) return res.status(404).json({ error: 'Question not found.' });

    const existing = db.prepare('SELECT * FROM mt_answers WHERE attempt_question_id = ?').get(aq.id);
    const selectedStr = selected == null ? null : (typeof selected === 'string' ? selected : JSON.stringify(selected));
    const now = new Date().toISOString();
    const first = existing?.first_answered_at
      || ((selectedStr || text) ? now : null);

    db.prepare(`
      UPDATE mt_answers SET
        selected_answer = ?,
        text_answer = ?,
        is_marked_review = ?,
        visited = ?,
        first_answered_at = COALESCE(?, first_answered_at),
        last_updated_at = ?,
        time_spent_sec = COALESCE(?, time_spent_sec)
      WHERE attempt_question_id = ?
    `).run(
      selectedStr,
      text ?? existing?.text_answer ?? null,
      marked_review ? 1 : 0,
      visited || selectedStr || text ? 1 : (existing?.visited || 0),
      first,
      now,
      time_spent_sec ?? existing?.time_spent_sec ?? 0,
      aq.id
    );

    // Practice mode immediate feedback
    let feedback = null;
    if (attempt.mode === 'practice' && (selectedStr || text)) {
      const g = gradeAnswer(aq.question_type, selectedStr, aq.correct_snapshot, text);
      feedback = {
        isCorrect: g.isCorrect,
        correct: JSON.parse(aq.correct_snapshot),
        explanation: aq.explanation_snapshot,
      };
    }

    res.json({ ok: true, savedAt: now, feedback });
  });

  router.post('/attempts/:id/heartbeat', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status !== 'in_progress') return res.json({ status: attempt.status });
    if (attempt.expiry_time && new Date(attempt.expiry_time) <= new Date()) {
      finalizeSubmission(attempt, 'auto', 'time_expired');
      return res.json({ status: 'submitted', reason: 'time_expired' });
    }
    const remainingMs = attempt.expiry_time
      ? Math.max(0, new Date(attempt.expiry_time) - Date.now())
      : null;
    res.json({
      status: 'in_progress',
      serverNow: new Date().toISOString(),
      expiryTime: attempt.expiry_time,
      remainingSec: remainingMs == null ? null : Math.ceil(remainingMs / 1000),
      warningCount: attempt.warning_count,
    });
  });

  router.post('/attempts/:id/integrity-event', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status !== 'in_progress') return res.status(400).json({ error: 'Not in progress.' });

    const { event_type, question_number, metadata } = req.body || {};
    if (!event_type) return res.status(400).json({ error: 'event_type required.' });

    const exam = db.prepare('SELECT * FROM mt_exams WHERE id = ?').get(attempt.exam_id);
    const countable = [
      'exit_fullscreen', 'tab_hidden', 'window_blur', 'copy', 'paste', 'cut',
      'contextmenu', 'print', 'devtools', 'back_navigation', 'duplicate_session',
    ].includes(event_type);

    let warningCount = attempt.warning_count || 0;
    let warningNumber = null;
    let autoSubmit = false;

    if (countable && attempt.mode !== 'practice') {
      warningCount += 1;
      warningNumber = warningCount;
      db.prepare('UPDATE mt_attempts SET warning_count = ?, updated_at = datetime(\'now\') WHERE id = ?')
        .run(warningCount, attempt.id);
      if (warningCount > (exam.max_integrity_warnings || 3)) {
        autoSubmit = true;
      }
    }

    db.prepare(`
      INSERT INTO mt_integrity_events
        (attempt_id, candidate_id, event_type, warning_number, question_number, metadata, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      attempt.id,
      req.user.id,
      event_type,
      warningNumber,
      question_number ?? null,
      JSON.stringify(metadata || {}),
      req.headers['user-agent'] || ''
    );

    if (autoSubmit) {
      finalizeSubmission(attempt, 'auto', 'integrity_limit');
      return res.json({
        ok: true,
        warningCount,
        warningNumber,
        autoSubmitted: true,
        message: 'Integrity warning limit exceeded. The test has been submitted.',
      });
    }

    res.json({
      ok: true,
      warningCount,
      warningNumber,
      maxWarnings: exam.max_integrity_warnings || 3,
      autoSubmitted: false,
    });
  });

  router.post('/attempts/:id/submit', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status === 'submitted') {
      return res.json({ ok: true, alreadySubmitted: true, attemptId: attempt.id });
    }
    if (attempt.status !== 'in_progress' && attempt.status !== 'created') {
      return res.status(400).json({ error: 'Cannot submit this attempt.' });
    }

    const key = req.body?.idempotency_key || req.headers['x-idempotency-key'];
    if (key) {
      const existing = db.prepare('SELECT id FROM mt_attempts WHERE idempotency_key = ?').get(key);
      if (existing && existing.id !== attempt.id) {
        return res.status(409).json({ error: 'Idempotency conflict.' });
      }
      db.prepare('UPDATE mt_attempts SET idempotency_key = ? WHERE id = ?').run(key, attempt.id);
    }

    const reason = req.body?.reason || 'candidate_submitted';
    const result = finalizeSubmission(attempt, 'manual', reason);
    res.json({ ok: true, attemptId: attempt.id, result });
  });

  router.get('/attempts/:id/result', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status !== 'submitted') return res.status(400).json({ error: 'Attempt not submitted yet.' });
    const exam = db.prepare('SELECT name, slug, passing_percent FROM mt_exams WHERE id = ?').get(attempt.exam_id);
    const integrity = db.prepare(
      'SELECT event_type, warning_number, event_timestamp, question_number FROM mt_integrity_events WHERE attempt_id = ? ORDER BY id'
    ).all(attempt.id);
    const rows = loadScoredRows(attempt.id);
    const analysis = scoreAttempt(rows);
    res.json({
      attempt: {
        id: attempt.id,
        status: attempt.status,
        mode: attempt.mode,
        start_time: attempt.start_time,
        end_time: attempt.end_time,
        submission_type: attempt.submission_type,
        submission_reason: attempt.submission_reason,
        score: attempt.score,
        max_score: attempt.max_score,
        percentage: attempt.percentage,
        passed: Boolean(attempt.passed),
        total_questions: attempt.total_questions,
        attempted_count: attempt.attempted_count,
        unattempted_count: attempt.unattempted_count,
        correct_count: attempt.correct_count,
        incorrect_count: attempt.incorrect_count,
        review_count: attempt.review_count,
        warning_count: attempt.warning_count,
      },
      exam,
      analysis,
      integrity,
      candidate: { id: req.user.id, name: req.user.name || null },
    });
  });

  router.get('/attempts/:id/review', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    if (attempt.status !== 'submitted' && attempt.mode !== 'practice') {
      return res.status(403).json({ error: 'Review available after submission.' });
    }
    const rows = loadScoredRows(attempt.id);
    const booklet = rows.map((row) => {
      const q = JSON.parse(row.question_snapshot);
      const options = JSON.parse(row.options_snapshot);
      const correct = JSON.parse(row.correct_snapshot);
      const graded = gradeAnswer(row.question_type, row.selected_answer, row.correct_snapshot, row.text_answer);
      const answered = (row.selected_answer != null && row.selected_answer !== '')
        || (row.text_answer != null && String(row.text_answer).trim() !== '');
      return {
        id: row.id,
        order: row.question_order,
        type: row.question_type,
        text: q.text,
        options,
        selected: row.selected_answer ? safeJson(row.selected_answer) : null,
        textAnswer: row.text_answer,
        correct,
        isCorrect: answered ? graded.isCorrect : null,
        unanswered: !answered,
        markedReview: Boolean(row.is_marked_review),
        marks: row.marks,
        negativeMarks: row.negative_marks,
        marksAwarded: answered ? (graded.isCorrect ? row.marks : -row.negative_marks) : 0,
        explanation: row.explanation_snapshot,
        subject: row.subject_name,
        topic: row.topic_name,
        difficulty: row.difficulty,
        timeSpentSec: row.time_spent_sec || 0,
      };
    });
    res.json({ attemptId: attempt.id, booklet });
  });

  router.post('/attempts/:id/report-question', requireAuth, (req, res) => {
    const attempt = getOwnedAttempt(req, res);
    if (!attempt) return;
    const { attempt_question_id, reason, comments } = req.body || {};
    const aq = db.prepare('SELECT * FROM mt_attempt_questions WHERE id = ? AND attempt_id = ?')
      .get(attempt_question_id, attempt.id);
    if (!aq) return res.status(404).json({ error: 'Question not found.' });
    db.prepare(`
      INSERT INTO mt_question_reports (question_id, attempt_id, candidate_id, reason, comments)
      VALUES (?, ?, ?, ?, ?)
    `).run(aq.original_question_id, attempt.id, req.user.id, reason || 'other', comments || '');
    res.json({ ok: true });
  });

  // ---------- admin ----------
  router.get('/admin/questions', requireAuth, requireAdmin, (req, res) => {
    const status = req.query.status || null;
    let sql = 'SELECT * FROM mt_questions WHERE 1=1';
    const params = [];
    if (status) { sql += ' AND review_status = ?'; params.push(status); }
    if (req.query.exam_id) { sql += ' AND exam_id = ?'; params.push(req.query.exam_id); }
    sql += ' ORDER BY id DESC LIMIT 200';
    const questions = db.prepare(sql).all(...params).map((q) => ({
      ...q,
      options: db.prepare('SELECT * FROM mt_question_options WHERE question_id = ? ORDER BY display_order').all(q.id),
    }));
    res.json({ questions });
  });

  router.post('/admin/questions/generate', requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await generateQuestionsWithGemini(req.body || {});
      const job = db.prepare(`
        INSERT INTO mt_ai_jobs (actor_id, exam_id, prompt, model, requested_count, status, raw_response, completed_at)
        VALUES (?, ?, ?, ?, ?, 'completed', ?, datetime('now'))
      `).run(
        req.user.id,
        req.body.exam_id || null,
        JSON.stringify(req.body || {}),
        process.env.GEMINI_MODEL || 'gemini-2.0-flash',
        req.body.count || 5,
        JSON.stringify(result.questions)
      );

      const saved = [];
      for (const q of result.questions) {
        const info = db.prepare(`
          INSERT INTO mt_questions
            (exam_id, question_type, question_text, explanation, difficulty, marks, negative_marks,
             is_ai_generated, ai_metadata, review_status, active, country, profession, job_role,
             subject_id, topic_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'draft', 0, ?, ?, ?, ?, ?)
        `).run(
          req.body.exam_id,
          q.questionType || 'single_choice',
          q.questionText,
          q.explanation || '',
          q.difficulty || 'medium',
          q.marks ?? 1,
          q.negativeMarks ?? 0.25,
          JSON.stringify({ jobId: job.lastInsertRowid }),
          q.country || req.body.country || null,
          q.profession || req.body.profession || null,
          q.jobRole || req.body.job_role || null,
          req.body.subject_id || null,
          req.body.topic_id || null
        );
        (q.options || []).forEach((o, i) => {
          db.prepare(`
            INSERT INTO mt_question_options (question_id, option_label, option_text, is_correct, display_order)
            VALUES (?, ?, ?, ?, ?)
          `).run(info.lastInsertRowid, o.label || String.fromCharCode(65 + i), o.text, o.isCorrect ? 1 : 0, i);
        });
        saved.push(info.lastInsertRowid);
      }
      res.json({ ok: true, jobId: job.lastInsertRowid, questionIds: saved, count: saved.length, source: result.source });
    } catch (err) {
      console.error('[mock-test] gemini generate', err);
      res.status(500).json({ error: err.message || 'Generation failed.' });
    }
  });

  router.post('/admin/questions/:id/review', requireAuth, requireAdmin, (req, res) => {
    const { action } = req.body || {};
    const q = db.prepare('SELECT * FROM mt_questions WHERE id = ?').get(req.params.id);
    if (!q) return res.status(404).json({ error: 'Not found.' });
    if (action === 'approve') {
      db.prepare(`UPDATE mt_questions SET review_status = 'approved', active = 1, updated_at = datetime('now') WHERE id = ?`).run(q.id);
    } else if (action === 'reject') {
      db.prepare(`UPDATE mt_questions SET review_status = 'rejected', active = 0, updated_at = datetime('now') WHERE id = ?`).run(q.id);
    } else {
      return res.status(400).json({ error: 'action must be approve or reject.' });
    }
    res.json({ ok: true });
  });

  router.post('/admin/questions/import', requireAuth, requireAdmin, (req, res) => {
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'rows[] required.' });
    const errors = [];
    let imported = 0;
    const batch = db.prepare(`
      INSERT INTO mt_import_batches (actor_id, filename, status, total_rows, imported_rows)
      VALUES (?, ?, 'running', ?, 0)
    `).run(req.user.id, req.body.filename || 'api-import', rows.length);
    const batchId = batch.lastInsertRowid;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      try {
        const exam = r.exam_id
          ? db.prepare('SELECT id FROM mt_exams WHERE id = ?').get(r.exam_id)
          : db.prepare('SELECT id FROM mt_exams WHERE slug = ? OR name = ?').get(r.exam, r.exam);
        if (!exam) throw new Error('Unknown exam');
        if (!r.question_text) throw new Error('question_text required');
        const type = r.question_type || 'single_choice';
        const info = db.prepare(`
          INSERT INTO mt_questions
            (exam_id, question_type, question_text, explanation, difficulty, marks, negative_marks,
             source_year, source_exam, is_previous_year, review_status, active, country, profession, job_role)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'approved', 1, ?, ?, ?)
        `).run(
          exam.id, type, r.question_text, r.explanation || '', r.difficulty || 'medium',
          Number(r.marks) || 1, Number(r.negative_marks) || 0.25,
          r.source_year || null, r.source_exam || null,
          r.country || null, r.profession || null, r.job_role || null
        );
        const labels = ['A', 'B', 'C', 'D', 'E'];
        labels.forEach((lab, idx) => {
          const text = r[`option_${lab.toLowerCase()}`] || r[`option_${lab}`];
          if (!text) return;
          const correct = String(r.correct_answer || '').toUpperCase().includes(lab);
          db.prepare(`
            INSERT INTO mt_question_options (question_id, option_label, option_text, is_correct, display_order)
            VALUES (?, ?, ?, ?, ?)
          `).run(info.lastInsertRowid, lab, text, correct ? 1 : 0, idx);
        });
        imported += 1;
      } catch (err) {
        errors.push({ row: i + 1, error: err.message });
      }
    }
    db.prepare(`
      UPDATE mt_import_batches SET status = ?, imported_rows = ?, error_report = ? WHERE id = ?
    `).run(errors.length ? 'completed_with_errors' : 'completed', imported, JSON.stringify(errors), batchId);
    res.json({ ok: true, batchId, imported, errors });
  });

  router.get('/admin/stats', requireAuth, requireAdmin, (_req, res) => {
    res.json({
      exams: db.prepare('SELECT COUNT(*) AS c FROM mt_exams').get().c,
      questions: db.prepare('SELECT COUNT(*) AS c FROM mt_questions').get().c,
      drafts: db.prepare(`SELECT COUNT(*) AS c FROM mt_questions WHERE review_status = 'draft'`).get().c,
      attempts: db.prepare('SELECT COUNT(*) AS c FROM mt_attempts').get().c,
      submitted: db.prepare(`SELECT COUNT(*) AS c FROM mt_attempts WHERE status = 'submitted'`).get().c,
      integrityEvents: db.prepare('SELECT COUNT(*) AS c FROM mt_integrity_events').get().c,
    });
  });

  // ---------- helpers ----------
  function getOwnedAttempt(req, res) {
    const attempt = db.prepare('SELECT * FROM mt_attempts WHERE id = ?').get(req.params.id);
    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found.' });
      return null;
    }
    if (attempt.candidate_id !== req.user.id && !req.user.isAdmin) {
      res.status(403).json({ error: 'Forbidden.' });
      return null;
    }
    return attempt;
  }

  function buildExamPayload(attempt, user) {
    const exam = db.prepare('SELECT * FROM mt_exams WHERE id = ?').get(attempt.exam_id);
    const questions = db.prepare(
      'SELECT * FROM mt_attempt_questions WHERE attempt_id = ? ORDER BY question_order'
    ).all(attempt.id);
    const answers = db.prepare(`
      SELECT a.* FROM mt_answers a
      JOIN mt_attempt_questions q ON q.id = a.attempt_question_id
      WHERE q.attempt_id = ?
    `).all(attempt.id);
    const byAq = Object.fromEntries(answers.map((a) => [a.attempt_question_id, a]));
    const remainingMs = attempt.expiry_time
      ? Math.max(0, new Date(attempt.expiry_time) - Date.now())
      : null;

    return {
      status: attempt.status,
      attemptId: attempt.id,
      sessionId: attempt.active_session_id,
      mode: attempt.mode,
      exam: {
        id: exam.id,
        name: exam.name,
        slug: exam.slug,
        calculatorType: exam.calculator_type,
        fullscreenRequired: attempt.mode === 'practice' ? false : Boolean(exam.fullscreen_required),
        maxWarnings: exam.max_integrity_warnings,
        passingPercent: exam.passing_percent,
        negativeMarking: Boolean(exam.negative_marking),
      },
      candidate: { id: user.id, name: user.name || 'Candidate' },
      startTime: attempt.start_time,
      expiryTime: attempt.expiry_time,
      remainingSec: remainingMs == null ? null : Math.ceil(remainingMs / 1000),
      warningCount: attempt.warning_count,
      serverNow: new Date().toISOString(),
      questions: questions.map((q) => toCandidateQuestion(q, byAq[q.id])),
      watermark: {
        userId: user.id,
        attemptId: attempt.id,
        at: new Date().toISOString(),
      },
    };
  }

  function loadScoredRows(attemptId) {
    return db.prepare(`
      SELECT q.*, a.selected_answer, a.text_answer, a.is_marked_review, a.time_spent_sec, a.visited
      FROM mt_attempt_questions q
      LEFT JOIN mt_answers a ON a.attempt_question_id = q.id
      WHERE q.attempt_id = ?
      ORDER BY q.question_order
    `).all(attemptId);
  }

  function finalizeSubmission(attempt, submissionType, reason) {
    const fresh = db.prepare('SELECT * FROM mt_attempts WHERE id = ?').get(attempt.id);
    if (fresh.status === 'submitted') {
      return {
        score: fresh.score,
        percentage: fresh.percentage,
        passed: Boolean(fresh.passed),
      };
    }
    const exam = db.prepare('SELECT * FROM mt_exams WHERE id = ?').get(attempt.exam_id);
    const rows = loadScoredRows(attempt.id);
    const analysis = scoreAttempt(rows);

    for (const row of rows) {
      if (!row._graded) continue;
      db.prepare(`
        UPDATE mt_answers SET is_correct = ?, marks_awarded = ? WHERE attempt_question_id = ?
      `).run(row._graded.isCorrect ? 1 : 0, row._graded.awarded, row.id);
    }

    const passed = analysis.percentage >= (exam.passing_percent || 60) ? 1 : 0;
    db.prepare(`
      UPDATE mt_attempts SET
        status = 'submitted',
        end_time = datetime('now'),
        submission_type = ?,
        submission_reason = ?,
        score = ?,
        max_score = ?,
        percentage = ?,
        passed = ?,
        attempted_count = ?,
        unattempted_count = ?,
        correct_count = ?,
        incorrect_count = ?,
        review_count = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      submissionType,
      reason,
      analysis.score,
      analysis.maxScore,
      analysis.percentage,
      passed,
      analysis.attempted,
      analysis.unattempted,
      analysis.correct,
      analysis.incorrect,
      analysis.review,
      attempt.id
    );

    return {
      score: analysis.score,
      maxScore: analysis.maxScore,
      percentage: analysis.percentage,
      passed: Boolean(passed),
      ...analysis,
    };
  }

  function safeJson(s) {
    try { return JSON.parse(s); } catch { return s; }
  }

  return router;
}
