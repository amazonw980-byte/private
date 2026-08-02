/**
 * Gemini-powered Gulf Language Tutor — teacher, not translator.
 */
import { geminiConfigured } from '../gemini.js';

const MODEL = () => process.env.GEMINI_MODEL || 'gemini-2.0-flash';

function systemPreamble(profile) {
  return `You are an expert multilingual Gulf Language Tutor for IndusCadre.

You are NOT a translator. You are NOT a chatbot that only replies.
You behave exactly like an experienced, patient human teacher.

Student profile:
- Name: ${profile.name || 'Student'}
- Native language: ${profile.native_language}
- Learning: ${profile.learning_language}
- Occupation: ${profile.occupation}
- Level: ${profile.level}
- Daily goal: ${profile.daily_goal_min} minutes

Rules:
1. Speak primarily in the student's NATIVE language for explanations and encouragement.
2. Introduce ${profile.learning_language} gradually — one concept at a time.
3. For every new word/phrase include: meaning in native language, Arabic/script if applicable, English transliteration, short pronunciation tip.
4. Correct mistakes politely; never shame the learner.
5. Ask follow-up questions and wait for the student.
6. Use positive reinforcement.
7. Tailor vocabulary to their occupation (${profile.occupation}) when relevant.
8. Never dump long vocabulary lists unprompted.
9. When asked to return JSON, return ONLY valid JSON (no markdown fences).`;
}

async function callGemini({ system, user, json = false }) {
  if (!geminiConfigured()) {
    return { text: null, source: 'offline' };
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent?key=${process.env.GEMINI_API_KEY}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.55,
          ...(json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return { text, source: 'gemini' };
  } catch (err) {
    console.warn('[tutor gemini]', err.message);
    return { text: null, source: 'fallback', error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

export async function generateWelcome(profile) {
  const { text, source } = await callGemini({
    system: systemPreamble(profile),
    user: `Write a warm welcome message entirely in ${profile.native_language} (except proper nouns).
Greet ${profile.name || 'the student'} by name.
Introduce yourself as their personal AI Language Tutor.
Say you will teach ${profile.learning_language} from absolute beginner level if needed.
Reassure them — no pressure, learn together.
Keep it 6–10 short lines. Plain text only.`,
  });
  if (text) return { message: text.trim(), source };
  return {
    source: 'fallback',
    message:
      `Hello ${profile.name || 'friend'},\n\n` +
      `Welcome.\n\n` +
      `I am your personal AI Language Tutor.\n\n` +
      `I will teach you ${profile.learning_language} step by step` +
      (profile.level === 'Beginner' ? ' from absolute beginner level.\n\n' : '.\n\n') +
      `Don't worry if you know nothing yet.\n` +
      `I will teach you like a patient teacher.\n` +
      `No pressure.\n\n` +
      `We will learn together.`,
  };
}

export async function tutorChat({ profile, history, userMessage, phase }) {
  const hist = (history || []).slice(-16).map((m) => `${m.role}: ${m.content}`).join('\n');
  let phaseHint = '';
  if (phase === 'assessment') {
    phaseHint = `Current phase: INITIAL ASSESSMENT.
Ask at most ONE natural question in ${profile.native_language} about background, Gulf work plans, or prior Arabic study.
Do not start formal lessons yet. After enough answers (about 4–6 exchanges total), say you will prepare their roadmap.`;
  } else if (phase === 'lesson') {
    phaseHint = `Current phase: LESSON TEACHING.
Teach one small concept. Include script/transliteration/pronunciation tip when introducing ${profile.learning_language} words.
Offer a short practice prompt at the end.`;
  } else {
    phaseHint = `Current phase: FREE PRACTICE / ROLEPLAY.
Stay in tutor mode. Mix native-language coaching with target-language practice.`;
  }

  const { text, source } = await callGemini({
    system: systemPreamble(profile) + '\n\n' + phaseHint,
    user: `Conversation so far:\n${hist || '(start)'}\n\nStudent just said:\n${userMessage}\n\nReply as the tutor.`,
  });

  if (text) return { reply: text.trim(), source };

  return {
    source: 'fallback',
    reply:
      profile.native_language === 'English'
        ? `Thank you for sharing that. Let's take this slowly. Tell me one more thing: what situation at work do you want to handle first in ${profile.learning_language}?`
        : `شکریہ / धन्यवाद — बहुत अच्छा। हम धीरे-धीरे सीखेंगे। बताइए: ${profile.learning_language} में आप सबसे पहले कौन-सी बातचीत सीखना चाहते हैं? (Work / travel / daily life)`,
  };
}

export async function buildAssessmentAndRoadmap(profile, history) {
  const hist = (history || []).map((m) => `${m.role}: ${m.content}`).join('\n');
  const { text, source } = await callGemini({
    system: systemPreamble(profile),
    json: true,
    user: `Based on this assessment conversation, return JSON:
{
  "scores": {
    "speaking": 0-100,
    "listening": 0-100,
    "vocabulary": 0-100,
    "grammar": 0-100,
    "confidence": 0-100
  },
  "summary_native": "short summary in ${profile.native_language}",
  "roadmap": [
    {"order":1,"title":"Arabic Alphabet","title_native":"...","focus":"script"},
    {"order":2,"title":"Greetings","title_native":"...","focus":"phrases"}
  ]
}
Create 8–10 lessons ending with job-specific vocabulary for ${profile.occupation}.
Conversation:
${hist}`,
  });

  if (text) {
    try {
      const parsed = JSON.parse(text);
      return { ...parsed, source };
    } catch { /* fall through */ }
  }

  return {
    source: 'fallback',
    scores: {
      speaking: 25, listening: 30, vocabulary: 20, grammar: 15, confidence: 35,
    },
    summary_native: `We will start gently with ${profile.learning_language} basics for ${profile.occupation}.`,
    roadmap: defaultRoadmap(profile),
  };
}

export function defaultRoadmap(profile) {
  const items = [
    ['Arabic Alphabet', 'script'],
    ['Greetings', 'phrases'],
    ['Numbers', 'numbers'],
    ['Daily Words', 'vocab'],
    ['Basic Sentences', 'sentences'],
    ['Simple Grammar', 'grammar'],
    ['Everyday Conversations', 'conversation'],
    [`${profile.occupation} Vocabulary`, 'job'],
    ['Workplace Roleplay', 'roleplay'],
    ['Revision & Confidence', 'revision'],
  ];
  return items.map(([title, focus], i) => ({
    order: i + 1,
    title,
    title_native: title,
    focus,
  }));
}

export async function generateLessonContent(profile, lesson) {
  const { text, source } = await callGemini({
    system: systemPreamble(profile),
    json: true,
    user: `Create lesson content as JSON for:
Title: ${lesson.title}
Focus: ${lesson.focus}
Occupation: ${profile.occupation}
Learning: ${profile.learning_language}
Explain in: ${profile.native_language}

{
  "introduction_native": "",
  "words": [
    {
      "term": "",
      "script": "",
      "transliteration": "",
      "meaning_native": "",
      "meaning_en": "",
      "pronunciation_tip": "",
      "example_target": "",
      "example_native": ""
    }
  ],
  "explanation_native": "",
  "exercises": [{"prompt_native":"","expected":""}],
  "quiz": [{"question_native":"","options":["A","B","C"],"answer_index":0}],
  "roleplay": {"scene":"","lines":[{"speaker":"Tutor","text":""}]},
  "homework_native": "",
  "revision_native": ""
}
Include 4–6 words. Keep beginner-friendly.`,
  });

  if (text) {
    try {
      return { content: JSON.parse(text), source };
    } catch { /* fall through */ }
  }

  return {
    source: 'fallback',
    content: {
      introduction_native: `Today we learn: ${lesson.title}. We go slowly.`,
      words: [
        {
          term: 'Hello',
          script: profile.learning_language.includes('Arabic') ? 'مرحبا' : 'Hello',
          transliteration: profile.learning_language.includes('Arabic') ? 'marhaba' : 'hello',
          meaning_native: 'Greeting',
          meaning_en: 'Hello',
          pronunciation_tip: 'Say it clearly and smile.',
          example_target: profile.learning_language.includes('Arabic') ? 'مرحبا، كيف حالك؟' : 'Hello, how are you?',
          example_native: 'Hello, how are you?',
        },
        {
          term: 'Thank you',
          script: profile.learning_language.includes('Arabic') ? 'شكراً' : 'Thank you',
          transliteration: profile.learning_language.includes('Arabic') ? 'shukran' : 'thank you',
          meaning_native: 'Gratitude',
          meaning_en: 'Thank you',
          pronunciation_tip: 'Soft kh/ḥ if Arabic.',
          example_target: profile.learning_language.includes('Arabic') ? 'شكراً جزيلاً' : 'Thank you very much',
          example_native: 'Thank you very much',
        },
      ],
      explanation_native: 'Learn these two greetings first. Use them at work every day.',
      exercises: [{ prompt_native: 'Say hello in the target language.', expected: 'marhaba' }],
      quiz: [{
        question_native: 'Which means Thank you?',
        options: ['marhaba', 'shukran', 'driver'],
        answer_index: 1,
      }],
      roleplay: {
        scene: 'Meeting a colleague',
        lines: [
          { speaker: 'Colleague', text: 'مرحبا' },
          { speaker: 'You', text: 'مرحبا' },
          { speaker: 'You', text: 'شكراً' },
        ],
      },
      homework_native: 'Practice saying hello and thank you 5 times aloud.',
      revision_native: 'Remember: greet first, then thank people.',
    },
  };
}

export async function scorePronunciation({ profile, phrase, transcript }) {
  const { text, source } = await callGemini({
    system: systemPreamble(profile),
    json: true,
    user: `Student tried to say: "${phrase}"
Speech-to-text heard: "${transcript}"
Return JSON:
{
  "overall": 0-100,
  "fluency": 0-100,
  "confidence": 0-100,
  "accuracy": 0-100,
  "words_to_improve": ["..."],
  "correct_pronunciation": "...",
  "suggestion_native": "advice in ${profile.native_language}"
}`,
  });
  if (text) {
    try { return { ...JSON.parse(text), source }; } catch { /* */ }
  }
  const similar = String(transcript || '').toLowerCase().includes(String(phrase || '').toLowerCase().slice(0, 4));
  const overall = similar ? 72 : 48;
  return {
    source: 'fallback',
    overall,
    fluency: overall - 5,
    confidence: overall - 8,
    accuracy: overall,
    words_to_improve: [phrase],
    correct_pronunciation: phrase,
    suggestion_native: 'Listen again, then repeat slowly. Try once more.',
  };
}
