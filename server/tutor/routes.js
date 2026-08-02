/**
 * AI Language Tutor API
 */
import { Router } from 'express';
import db, {
  NATIVE_LANGUAGES, LEARNING_LANGUAGES, OCCUPATIONS, LEVELS, GOALS,
} from './schema.js';
import {
  generateWelcome,
  tutorChat,
  buildAssessmentAndRoadmap,
  generateLessonContent,
  scorePronunciation,
  defaultRoadmap,
} from './gemini-tutor.js';

function today() {
  return new Date().toISOString().slice(0, 10);
}

function getProfile(candidateId) {
  return db.prepare('SELECT * FROM tutor_profiles WHERE candidate_id = ?').get(candidateId);
}

function publicProfile(row) {
  if (!row) return null;
  return {
    id: row.id,
    candidate_id: row.candidate_id,
    name: row.name,
    native_language: row.native_language,
    learning_language: row.learning_language,
    occupation: row.occupation,
    level: row.level,
    daily_goal_min: row.daily_goal_min,
    assessment: row.assessment_json ? JSON.parse(row.assessment_json) : null,
    roadmap: row.roadmap_json ? JSON.parse(row.roadmap_json) : null,
    xp: row.xp,
    coins: row.coins,
    streak: row.streak,
    last_study_date: row.last_study_date,
    scores: {
      speaking: row.speaking_score,
      listening: row.listening_score,
      vocabulary: row.vocabulary_score,
      grammar: row.grammar_score,
      confidence: row.confidence_score,
    },
    onboarding_done: Boolean(row.onboarding_done),
    assessment_done: Boolean(row.assessment_done),
  };
}

function bumpXp(profileId, amount, minutes = 0) {
  const p = db.prepare('SELECT * FROM tutor_profiles WHERE id = ?').get(profileId);
  if (!p) return;
  const d = today();
  let streak = p.streak || 0;
  if (p.last_study_date !== d) {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    streak = p.last_study_date === yesterday ? streak + 1 : 1;
  }
  db.prepare(`
    UPDATE tutor_profiles SET xp = xp + ?, coins = coins + ?, streak = ?, last_study_date = ?,
      updated_at = datetime('now') WHERE id = ?
  `).run(amount, Math.floor(amount / 2), streak, d, profileId);

  const day = db.prepare('SELECT * FROM tutor_daily WHERE profile_id = ? AND study_date = ?').get(profileId, d);
  if (day) {
    db.prepare(`
      UPDATE tutor_daily SET minutes = minutes + ?, xp_earned = xp_earned + ? WHERE id = ?
    `).run(minutes, amount, day.id);
  } else {
    db.prepare(`
      INSERT INTO tutor_daily (profile_id, study_date, minutes, xp_earned) VALUES (?, ?, ?, ?)
    `).run(profileId, d, minutes, amount);
  }

  // achievements
  const grant = (code, title) => {
    try {
      db.prepare('INSERT INTO tutor_achievements (profile_id, code, title) VALUES (?, ?, ?)').run(profileId, code, title);
    } catch { /* unique */ }
  };
  if (streak >= 3) grant('streak_3', '3-day streak');
  if (streak >= 7) grant('streak_7', '7-day streak');
  if ((p.xp + amount) >= 100) grant('xp_100', '100 XP');
}

function addMessage(profileId, role, content, phase, meta) {
  db.prepare(`
    INSERT INTO tutor_messages (profile_id, role, content, phase, meta_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(profileId, role, content, phase || null, meta ? JSON.stringify(meta) : null);
}

function recentMessages(profileId, limit = 20) {
  return db.prepare(`
    SELECT role, content, phase, created_at FROM tutor_messages
    WHERE profile_id = ? ORDER BY id DESC LIMIT ?
  `).all(profileId, limit).reverse();
}

export function createTutorRouter({ requireAuth }) {
  const router = Router();

  router.get('/meta', (_req, res) => {
    res.json({
      nativeLanguages: NATIVE_LANGUAGES,
      learningLanguages: LEARNING_LANGUAGES,
      occupations: OCCUPATIONS,
      levels: LEVELS,
      goals: GOALS,
    });
  });

  router.get('/me', requireAuth, (req, res) => {
    const profile = getProfile(req.user.id);
    if (!profile) return res.json({ profile: null });
    const lessons = db.prepare(
      'SELECT id, lesson_order, title, title_native, focus, status, completed_at FROM tutor_lessons WHERE profile_id = ? ORDER BY lesson_order'
    ).all(profile.id);
    const achievements = db.prepare(
      'SELECT code, title, earned_at FROM tutor_achievements WHERE profile_id = ? ORDER BY id DESC'
    ).all(profile.id);
    const vocabCount = db.prepare('SELECT COUNT(*) AS c FROM tutor_vocab WHERE profile_id = ?').get(profile.id).c;
    const completed = lessons.filter((l) => l.status === 'completed').length;
    res.json({
      profile: publicProfile(profile),
      lessons,
      achievements,
      stats: {
        lessonsCompleted: completed,
        wordsLearned: vocabCount,
        nextLesson: lessons.find((l) => l.status === 'available' || l.status === 'in_progress') || lessons.find((l) => l.status === 'locked'),
      },
    });
  });

  router.post('/onboarding', requireAuth, async (req, res) => {
    try {
      const {
        name, native_language, learning_language, occupation, level, daily_goal_min,
      } = req.body || {};
      if (!NATIVE_LANGUAGES.includes(native_language)) {
        return res.status(400).json({ error: 'Invalid native language.' });
      }
      if (!LEARNING_LANGUAGES.includes(learning_language)) {
        return res.status(400).json({ error: 'Invalid learning language.' });
      }
      if (!OCCUPATIONS.includes(occupation)) {
        return res.status(400).json({ error: 'Invalid occupation.' });
      }
      const lvl = LEVELS.includes(level) ? level : 'Beginner';
      const goal = GOALS.includes(Number(daily_goal_min)) ? Number(daily_goal_min) : 20;
      const displayName = (name || req.user.name || 'Student').trim();

      const existing = getProfile(req.user.id);
      let profileId;
      if (existing) {
        db.prepare(`
          UPDATE tutor_profiles SET name=?, native_language=?, learning_language=?, occupation=?,
            level=?, daily_goal_min=?, onboarding_done=1, assessment_done=0, updated_at=datetime('now')
          WHERE id=?
        `).run(displayName, native_language, learning_language, occupation, lvl, goal, existing.id);
        profileId = existing.id;
        db.prepare('DELETE FROM tutor_lessons WHERE profile_id = ?').run(profileId);
        db.prepare('DELETE FROM tutor_messages WHERE profile_id = ?').run(profileId);
      } else {
        const info = db.prepare(`
          INSERT INTO tutor_profiles
            (candidate_id, name, native_language, learning_language, occupation, level, daily_goal_min, onboarding_done)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `).run(req.user.id, displayName, native_language, learning_language, occupation, lvl, goal);
        profileId = info.lastInsertRowid;
      }

      const profile = db.prepare('SELECT * FROM tutor_profiles WHERE id = ?').get(profileId);
      const welcome = await generateWelcome(profile);
      addMessage(profileId, 'assistant', welcome.message, 'welcome');

      // first assessment prompt
      const firstQ = native_language === 'English'
        ? `Before we start lessons, I'd like to know you a little. Where are you from?`
        : `पाठ शुरू करने से पहले / شروع کرنے سے پہلے — थोड़ी जान-पहचान। आप कहाँ से हैं? (Where are you from?)`;
      addMessage(profileId, 'assistant', firstQ, 'assessment');

      res.json({
        ok: true,
        profile: publicProfile(profile),
        messages: recentMessages(profileId),
      });
    } catch (err) {
      console.error('[tutor] onboarding', err);
      res.status(500).json({ error: err.message || 'Onboarding failed.' });
    }
  });

  router.get('/messages', requireAuth, (req, res) => {
    const profile = getProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Complete onboarding first.' });
    res.json({ messages: recentMessages(profile.id, 50) });
  });

  router.post('/chat', requireAuth, async (req, res) => {
    try {
      const profile = getProfile(req.user.id);
      if (!profile) return res.status(404).json({ error: 'Complete onboarding first.' });
      const text = String(req.body?.message || '').trim();
      if (!text) return res.status(400).json({ error: 'Message required.' });

      const phase = profile.assessment_done ? (req.body.phase || 'lesson') : 'assessment';
      addMessage(profile.id, 'user', text, phase);
      const history = recentMessages(profile.id, 20);

      // count assessment user turns
      const assessTurns = history.filter((m) => m.phase === 'assessment' && m.role === 'user').length;

      let reply;
      let roadmapReady = false;

      if (!profile.assessment_done && assessTurns >= 4) {
        const built = await buildAssessmentAndRoadmap(profile, history);
        db.prepare(`
          UPDATE tutor_profiles SET
            assessment_json = ?, roadmap_json = ?, assessment_done = 1,
            speaking_score = ?, listening_score = ?, vocabulary_score = ?, grammar_score = ?, confidence_score = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(
          JSON.stringify(built.scores || {}),
          JSON.stringify(built.roadmap || defaultRoadmap(profile)),
          built.scores?.speaking ?? 25,
          built.scores?.listening ?? 30,
          built.scores?.vocabulary ?? 20,
          built.scores?.grammar ?? 15,
          built.scores?.confidence ?? 35,
          profile.id
        );

        // create lessons
        db.prepare('DELETE FROM tutor_lessons WHERE profile_id = ?').run(profile.id);
        const roadmap = built.roadmap || defaultRoadmap(profile);
        roadmap.forEach((item, idx) => {
          db.prepare(`
            INSERT INTO tutor_lessons (profile_id, lesson_order, title, title_native, focus, status)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            profile.id,
            item.order || idx + 1,
            item.title,
            item.title_native || item.title,
            item.focus || 'general',
            idx === 0 ? 'available' : 'locked'
          );
        });

        reply =
          (built.summary_native || 'Your personal roadmap is ready.') +
          `\n\nI estimated your starting levels and prepared ${roadmap.length} lessons. Open Lesson 1 whenever you are ready — we will go slowly.`;
        addMessage(profile.id, 'assistant', reply, 'roadmap', { scores: built.scores });
        roadmapReady = true;
        bumpXp(profile.id, 30, 5);
      } else {
        const out = await tutorChat({ profile, history, userMessage: text, phase });
        reply = out.reply;
        addMessage(profile.id, 'assistant', reply, phase);
        bumpXp(profile.id, 5, 1);
      }

      res.json({
        ok: true,
        reply,
        roadmapReady,
        messages: recentMessages(profile.id, 50),
        profile: publicProfile(getProfile(req.user.id)),
      });
    } catch (err) {
      console.error('[tutor] chat', err);
      res.status(500).json({ error: err.message || 'Chat failed.' });
    }
  });

  router.get('/lessons/:id', requireAuth, async (req, res) => {
    try {
      const profile = getProfile(req.user.id);
      if (!profile) return res.status(404).json({ error: 'Complete onboarding first.' });
      const lesson = db.prepare(
        'SELECT * FROM tutor_lessons WHERE id = ? AND profile_id = ?'
      ).get(req.params.id, profile.id);
      if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });
      if (lesson.status === 'locked') {
        return res.status(403).json({ error: 'Complete the previous lesson first.' });
      }

      let content = lesson.content_json ? JSON.parse(lesson.content_json) : null;
      if (!content) {
        const gen = await generateLessonContent(profile, lesson);
        content = gen.content;
        db.prepare('UPDATE tutor_lessons SET content_json = ?, status = ? WHERE id = ?')
          .run(JSON.stringify(content), 'in_progress', lesson.id);
        // vocab
        for (const w of content.words || []) {
          try {
            db.prepare(`
              INSERT INTO tutor_vocab (profile_id, term, transliteration, meaning_native, meaning_en)
              VALUES (?, ?, ?, ?, ?)
            `).run(profile.id, w.term || w.script, w.transliteration, w.meaning_native, w.meaning_en);
          } catch { /* dup */ }
        }
      }

      res.json({ lesson: { ...lesson, content } });
    } catch (err) {
      console.error('[tutor] lesson', err);
      res.status(500).json({ error: err.message || 'Could not load lesson.' });
    }
  });

  router.post('/lessons/:id/complete', requireAuth, (req, res) => {
    const profile = getProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Complete onboarding first.' });
    const lesson = db.prepare(
      'SELECT * FROM tutor_lessons WHERE id = ? AND profile_id = ?'
    ).get(req.params.id, profile.id);
    if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });

    db.prepare(`
      UPDATE tutor_lessons SET status = 'completed', completed_at = datetime('now') WHERE id = ?
    `).run(lesson.id);

    const next = db.prepare(`
      SELECT id FROM tutor_lessons WHERE profile_id = ? AND lesson_order = ? AND status = 'locked'
    `).get(profile.id, lesson.lesson_order + 1);
    if (next) {
      db.prepare(`UPDATE tutor_lessons SET status = 'available' WHERE id = ?`).run(next.id);
    }

    bumpXp(profile.id, 40, profile.daily_goal_min || 20);
    const day = db.prepare('SELECT * FROM tutor_daily WHERE profile_id = ? AND study_date = ?').get(profile.id, today());
    if (day) {
      db.prepare('UPDATE tutor_daily SET lessons_done = lessons_done + 1 WHERE id = ?').run(day.id);
    }

    const grant = (code, title) => {
      try {
        db.prepare('INSERT INTO tutor_achievements (profile_id, code, title) VALUES (?, ?, ?)').run(profile.id, code, title);
      } catch { /* */ }
    };
    grant('first_lesson', 'First lesson complete');
    const done = db.prepare(
      `SELECT COUNT(*) AS c FROM tutor_lessons WHERE profile_id = ? AND status = 'completed'`
    ).get(profile.id).c;
    if (done >= 5) grant('five_lessons', '5 lessons complete');

    res.json({ ok: true, profile: publicProfile(getProfile(req.user.id)) });
  });

  router.post('/pronunciation', requireAuth, async (req, res) => {
    try {
      const profile = getProfile(req.user.id);
      if (!profile) return res.status(404).json({ error: 'Complete onboarding first.' });
      const { phrase, transcript } = req.body || {};
      const scored = await scorePronunciation({
        profile,
        phrase: phrase || '',
        transcript: transcript || '',
      });
      db.prepare(`
        INSERT INTO tutor_pronunciation
          (profile_id, phrase, transcript, overall, fluency, confidence, accuracy, feedback_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        profile.id,
        phrase || '',
        transcript || '',
        scored.overall ?? 0,
        scored.fluency ?? 0,
        scored.confidence ?? 0,
        scored.accuracy ?? 0,
        JSON.stringify(scored)
      );
      db.prepare(`
        UPDATE tutor_profiles SET speaking_score = ROUND((speaking_score + ?) / 2.0, 1), updated_at = datetime('now')
        WHERE id = ?
      `).run(scored.overall ?? 0, profile.id);
      bumpXp(profile.id, 8, 2);
      res.json({ ok: true, score: scored });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Pronunciation scoring failed.' });
    }
  });

  router.get('/vocab', requireAuth, (req, res) => {
    const profile = getProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Complete onboarding first.' });
    const words = db.prepare(
      'SELECT * FROM tutor_vocab WHERE profile_id = ? ORDER BY id DESC LIMIT 100'
    ).all(profile.id);
    res.json({ words });
  });

  return router;
}
