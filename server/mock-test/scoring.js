/** Server-side scoring — never trust the client. */

export function normalizeSelected(selected) {
  if (selected == null || selected === '') return null;
  if (Array.isArray(selected)) return selected.map(String).sort();
  try {
    const parsed = JSON.parse(selected);
    if (Array.isArray(parsed)) return parsed.map(String).sort();
  } catch { /* plain string */ }
  return String(selected);
}

export function gradeAnswer(questionType, selectedAnswer, correctSnapshot, textAnswer) {
  const correct = typeof correctSnapshot === 'string'
    ? JSON.parse(correctSnapshot)
    : correctSnapshot;

  if (questionType === 'numeric') {
    const expected = Number(Array.isArray(correct) ? correct[0] : correct);
    const given = Number(textAnswer ?? selectedAnswer);
    if (!Number.isFinite(given) || !Number.isFinite(expected)) {
      return { isCorrect: false };
    }
    return { isCorrect: Math.abs(given - expected) < 1e-6 };
  }

  if (questionType === 'multiple_select') {
    const sel = normalizeSelected(selectedAnswer) || [];
    const need = (Array.isArray(correct) ? correct : [correct]).map(String).sort();
    const ok = sel.length === need.length && sel.every((v, i) => v === need[i]);
    return { isCorrect: ok };
  }

  // single_choice / true_false
  const sel = normalizeSelected(selectedAnswer);
  const need = Array.isArray(correct) ? String(correct[0]) : String(correct);
  return { isCorrect: sel != null && String(Array.isArray(sel) ? sel[0] : sel) === need };
}

export function scoreAttempt(rows) {
  let score = 0;
  let maxScore = 0;
  let attempted = 0;
  let correct = 0;
  let incorrect = 0;
  let review = 0;
  const subjectStats = {};
  const topicStats = {};
  const diffStats = {};

  for (const row of rows) {
    const marks = Number(row.marks) || 0;
    const neg = Number(row.negative_marks) || 0;
    maxScore += marks;
    if (row.is_marked_review) review += 1;

    const answered = (row.selected_answer != null && row.selected_answer !== '')
      || (row.text_answer != null && String(row.text_answer).trim() !== '');

    const bump = (map, key) => {
      if (!key) return;
      if (!map[key]) map[key] = { correct: 0, incorrect: 0, unattempted: 0, marks: 0, max: 0 };
      map[key].max += marks;
    };
    bump(subjectStats, row.subject_name);
    bump(topicStats, row.topic_name);
    bump(diffStats, row.difficulty);

    if (!answered) {
      if (subjectStats[row.subject_name]) subjectStats[row.subject_name].unattempted += 1;
      if (topicStats[row.topic_name]) topicStats[row.topic_name].unattempted += 1;
      if (diffStats[row.difficulty]) diffStats[row.difficulty].unattempted += 1;
      continue;
    }
    attempted += 1;

    const { isCorrect } = gradeAnswer(
      row.question_type,
      row.selected_answer,
      row.correct_snapshot,
      row.text_answer
    );

    let awarded = 0;
    if (isCorrect) {
      awarded = marks;
      correct += 1;
      if (subjectStats[row.subject_name]) subjectStats[row.subject_name].correct += 1;
      if (topicStats[row.topic_name]) topicStats[row.topic_name].correct += 1;
      if (diffStats[row.difficulty]) diffStats[row.difficulty].correct += 1;
    } else {
      awarded = -neg;
      incorrect += 1;
      if (subjectStats[row.subject_name]) subjectStats[row.subject_name].incorrect += 1;
      if (topicStats[row.topic_name]) topicStats[row.topic_name].incorrect += 1;
      if (diffStats[row.difficulty]) diffStats[row.difficulty].incorrect += 1;
    }
    score += awarded;
    if (subjectStats[row.subject_name]) subjectStats[row.subject_name].marks += awarded;
    if (topicStats[row.topic_name]) topicStats[row.topic_name].marks += awarded;
    if (diffStats[row.difficulty]) diffStats[row.difficulty].marks += awarded;

    row._graded = { isCorrect, awarded };
  }

  const percentage = maxScore > 0 ? Math.round((Math.max(0, score) / maxScore) * 10000) / 100 : 0;
  return {
    score: Math.round(score * 100) / 100,
    maxScore,
    percentage,
    attempted,
    unattempted: rows.length - attempted,
    correct,
    incorrect,
    review,
    subjectStats,
    topicStats,
    diffStats,
  };
}
