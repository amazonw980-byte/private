import db from './schema.js';

function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Mulberry32 seeded PRNG for reproducible option shuffle within an attempt. */
export function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function pickByDifficulty(pool, total, dist) {
  const easyN = Math.round(total * (dist.easy ?? 0.3));
  const hardN = Math.round(total * (dist.hard ?? 0.2));
  const mediumN = Math.max(0, total - easyN - hardN);
  const buckets = {
    easy: shuffle(pool.filter((q) => q.difficulty === 'easy')),
    medium: shuffle(pool.filter((q) => q.difficulty === 'medium')),
    hard: shuffle(pool.filter((q) => q.difficulty === 'hard')),
  };
  const picked = [];
  const take = (key, n) => {
    while (n > 0 && buckets[key].length) {
      picked.push(buckets[key].shift());
      n -= 1;
    }
    return n;
  };
  let short = 0;
  short += take('easy', easyN);
  short += take('medium', mediumN);
  short += take('hard', hardN);
  // Fill shortages from remaining pool
  const rest = shuffle([
    ...buckets.easy,
    ...buckets.medium,
    ...buckets.hard,
  ].filter((q) => !picked.includes(q)));
  while (picked.length < total && rest.length) picked.push(rest.shift());
  return { picked, shortfall: Math.max(0, total - picked.length) };
}

export function generateAttemptQuestions({ examId, template, seed }) {
  const total = template.total_questions || 20;
  const dist = template.difficulty_dist
    ? JSON.parse(template.difficulty_dist)
    : { easy: 0.3, medium: 0.5, hard: 0.2 };

  const pool = db.prepare(`
    SELECT q.*, s.name AS subject_name, t.name AS topic_name
    FROM mt_questions q
    LEFT JOIN mt_subjects s ON s.id = q.subject_id
    LEFT JOIN mt_topics t ON t.id = q.topic_id
    WHERE q.exam_id = ? AND q.active = 1 AND q.review_status = 'approved'
  `).all(examId);

  if (!pool.length) {
    throw new Error('No approved questions available for this exam.');
  }

  const { picked, shortfall } = pickByDifficulty(pool, Math.min(total, pool.length), dist);
  if (!picked.length) throw new Error('Could not assemble a question set for this configuration.');

  const rng = mulberry32(seed || Date.now());
  const ordered = template.randomize_questions ? shuffle(picked, rng) : picked;

  return ordered.map((q, idx) => {
    let options = db.prepare(
      'SELECT option_label, option_text, is_correct, display_order FROM mt_question_options WHERE question_id = ? ORDER BY display_order, id'
    ).all(q.id);

    if (template.randomize_options && q.question_type !== 'numeric') {
      options = shuffle(options, rng).map((o, i) => ({
        ...o,
        option_label: String.fromCharCode(65 + i),
        display_order: i,
      }));
    }

    const correct = options.filter((o) => o.is_correct).map((o) => o.option_label);
    // Candidate-facing options never include is_correct
    const publicOptions = options.map(({ option_label, option_text, display_order }) => ({
      label: option_label,
      text: option_text,
      order: display_order,
    }));

    return {
      original_question_id: q.id,
      question_snapshot: JSON.stringify({
        text: q.question_text,
        type: q.question_type,
      }),
      options_snapshot: JSON.stringify(publicOptions),
      correct_snapshot: JSON.stringify(correct),
      explanation_snapshot: q.explanation || '',
      question_order: idx + 1,
      section_order: 0,
      marks: q.marks,
      negative_marks: q.negative_marks,
      subject_name: q.subject_name,
      topic_name: q.topic_name,
      difficulty: q.difficulty,
      question_type: q.question_type,
    };
  });
}

/** Strip secrets for in-exam payload. */
export function toCandidateQuestion(row, answerRow) {
  const q = JSON.parse(row.question_snapshot);
  const options = JSON.parse(row.options_snapshot);
  return {
    id: row.id,
    order: row.question_order,
    type: row.question_type || q.type,
    text: q.text,
    options,
    marks: row.marks,
    negative_marks: row.negative_marks,
    subject: row.subject_name,
    topic: row.topic_name,
    difficulty: row.difficulty,
    answer: {
      selected: answerRow?.selected_answer ? safeParse(answerRow.selected_answer) : null,
      text: answerRow?.text_answer || null,
      markedReview: Boolean(answerRow?.is_marked_review),
      visited: Boolean(answerRow?.visited),
    },
  };
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return s; }
}
