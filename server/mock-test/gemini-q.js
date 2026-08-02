/**
 * Admin Gemini question generation — server-side only.
 */
import { geminiConfigured } from '../gemini.js';

const MODEL = () => process.env.GEMINI_MODEL || 'gemini-2.0-flash';

function validateQuestion(q) {
  if (!q || typeof q.questionText !== 'string' || !q.questionText.trim()) return 'missing questionText';
  const type = q.questionType || 'single_choice';
  if (!['single_choice', 'multiple_select', 'true_false', 'numeric'].includes(type)) {
    return 'invalid questionType';
  }
  if (type !== 'numeric') {
    if (!Array.isArray(q.options) || q.options.length < 2) return 'need options';
    if (!q.options.some((o) => o.isCorrect)) return 'need a correct option';
  }
  return null;
}

function fallbackQuestions(body) {
  const n = Math.min(Number(body.count) || 5, 10);
  const topic = body.topic || body.subject || 'Clinical practice';
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      questionType: 'single_choice',
      questionText: `[Draft ${i + 1}] In ${topic} for ${body.profession || 'healthcare'} practice in ${body.country || 'the Gulf'}, which action is most appropriate?`,
      options: [
        { label: 'A', text: 'Ignore escalation protocols', isCorrect: false },
        { label: 'B', text: 'Follow evidence-based guidelines and escalate appropriately', isCorrect: true },
        { label: 'C', text: 'Document nothing', isCorrect: false },
        { label: 'D', text: 'Delay all assessments indefinitely', isCorrect: false },
      ],
      explanation: 'Evidence-based practice and timely escalation protect patients. (Rule-based draft — review before publish.)',
      difficulty: body.difficulty || 'medium',
      subject: body.subject || topic,
      topic,
      country: body.country || '',
      profession: body.profession || '',
      jobRole: body.job_role || '',
      marks: 1,
      negativeMarks: 0.25,
    });
  }
  return out;
}

export async function generateQuestionsWithGemini(body) {
  const count = Math.min(Math.max(Number(body.count) || 5, 1), 20);

  if (!geminiConfigured()) {
    return { questions: fallbackQuestions({ ...body, count }), source: 'rules' };
  }

  const prompt = `You are a medical licensing exam item writer for IndusCadre mock tests.
Return ONLY valid JSON (no markdown) with shape:
{"questions":[{"questionType":"single_choice","questionText":"","options":[{"label":"A","text":"","isCorrect":false}],"explanation":"","difficulty":"medium","subject":"","topic":"","country":"","profession":"","jobRole":"","marks":1,"negativeMarks":0.25}]}

Rules:
- Generate exactly ${count} high-quality items.
- questionType one of: single_choice, multiple_select, true_false, numeric.
- Exactly one correct option for single_choice/true_false; one or more for multiple_select.
- Align with country=${body.country || 'Gulf'}, profession=${body.profession || 'Nurse'}, jobRole=${body.job_role || ''}, exam=${body.exam || ''}, subject=${body.subject || ''}, topic=${body.topic || ''}, difficulty=${body.difficulty || 'medium'}.
- Do not include real patient identifiers or private data.
- Explanations must teach the rationale.

Context notes: ${body.notes || 'none'}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent?key=${process.env.GEMINI_API_KEY}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, responseMimeType: 'application/json' },
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(text);
    const questions = Array.isArray(parsed.questions) ? parsed.questions : [];
    const valid = [];
    for (const q of questions) {
      const err = validateQuestion(q);
      if (!err) valid.push(q);
    }
    if (!valid.length) throw new Error('Gemini returned no valid questions.');
    return { questions: valid.slice(0, count), source: 'gemini' };
  } catch (err) {
    console.warn('[mock-test gemini]', err.message);
    return { questions: fallbackQuestions({ ...body, count }), source: 'rules_fallback' };
  } finally {
    clearTimeout(timer);
  }
}
