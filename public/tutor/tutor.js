/* IndusCadre AI Language Tutor SPA — JWT via ic_token */
(function () {
  const API = ((window.IC_CONFIG && window.IC_CONFIG.API_BASE) || '') + '/api/tutor';
  const app = document.getElementById('app');
  let token = null;
  try { token = localStorage.getItem('ic_token'); } catch (e) {}
  let meta = null;
  let me = null;
  let onboard = { step: 1, name: '', native_language: '', learning_language: '', occupation: '', level: 'Beginner', daily_goal_min: 20 };
  let chatBusy = false;
  let recognition = null;
  let listening = false;
  let notes = {};
  let bookmarks = {};
  try {
    notes = JSON.parse(localStorage.getItem('ic_tutor_notes') || '{}');
    bookmarks = JSON.parse(localStorage.getItem('ic_tutor_bookmarks') || '{}');
  } catch (e) {}

  if (localStorage.getItem('ic_tutor_dark') === '1') document.body.classList.add('dark');

  function authHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = 'Bearer ' + token;
    return h;
  }
  async function api(path, opts = {}) {
    const url = (typeof window.icApiUrl === 'function')
      ? window.icApiUrl('/api/tutor' + path)
      : (((window.IC_CONFIG && window.IC_CONFIG.API_BASE) || '') + '/api/tutor' + path);
    const res = await fetch(url, {
      ...opts,
      headers: { ...authHeaders(), ...(opts.headers || {}) },
      body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || data.needsAuth) {
      redirectLogin();
      throw new Error('Authentication required');
    }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }
  function redirectLogin() {
    const next = encodeURIComponent(location.pathname + location.search);
    location.href = '/?login=1&next=' + next;
  }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2800);
  }
  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
  }
  function go(path) {
    history.pushState({}, '', path);
    route();
  }
  async function ensureAuth() {
    if (!token) { redirectLogin(); return false; }
    return true;
  }
  async function loadMeta() {
    if (!meta) meta = await api('/meta');
    return meta;
  }
  async function loadMe() {
    me = await api('/me');
    return me;
  }

  function speak(text, rate) {
    if (!window.speechSynthesis) return toast('Speech not supported in this browser.');
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = rate || 0.9;
    const voices = window.speechSynthesis.getVoices();
    const ar = voices.find((v) => /ar/i.test(v.lang));
    if (ar && /[\u0600-\u06FF]/.test(text)) u.voice = ar;
    window.speechSynthesis.speak(u);
  }
  function stopSpeak() { if (window.speechSynthesis) window.speechSynthesis.cancel(); }

  function startListen(onResult) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Speech recognition not supported. Use Chrome or Edge.'); return; }
    if (recognition) { try { recognition.stop(); } catch (e) {} }
    recognition = new SR();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.onresult = (ev) => {
      const t = ev.results[0][0].transcript;
      onResult(t);
    };
    recognition.onerror = () => { listening = false; updateMicBtns(); toast('Mic error — try again.'); };
    recognition.onend = () => { listening = false; updateMicBtns(); };
    listening = true;
    updateMicBtns();
    recognition.start();
  }
  function stopListen() {
    if (recognition) try { recognition.stop(); } catch (e) {}
    listening = false;
    updateMicBtns();
  }
  function updateMicBtns() {
    document.querySelectorAll('[data-mic]').forEach((b) => {
      b.classList.toggle('active', listening);
    });
  }

  function route() {
    const path = location.pathname.replace(/\/$/, '') || '/tutor';
    document.querySelectorAll('[data-nav]').forEach((a) => {
      const href = a.getAttribute('href');
      a.classList.toggle('active', path === href || (a.dataset.nav === 'home' && (path === '/tutor' || path === '/tutor/')));
    });
    if (path === '/tutor' || path === '/tutor/') return renderHome();
    if (path === '/tutor/onboarding') return renderOnboarding();
    if (path === '/tutor/lessons') return renderLessons();
    if (path === '/tutor/chat') return renderChat();
    const lesson = path.match(/^\/tutor\/lesson\/(\d+)$/);
    if (lesson) return renderLesson(lesson[1]);
    app.innerHTML = '<p>Page not found. <a href="/tutor">Back</a></p>';
  }

  // ---------- Home / Dashboard ----------
  async function renderHome() {
    if (!(await ensureAuth())) return;
    app.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    try {
      await loadMeta();
      await loadMe();
    } catch (e) {
      app.innerHTML = `<p class="lead">${esc(e.message)}</p>`;
      return;
    }
    if (!me.profile || !me.profile.onboarding_done) {
      go('/tutor/onboarding');
      return;
    }
    // Default experience: voice-first (Gemini Live style)
    return renderVoice();
  }

  async function renderVoice() {
    if (!(await ensureAuth())) return;
    await loadMe();
    if (!me.profile?.onboarding_done) { go('/tutor/onboarding'); return; }
    let lastAi = '';
    let continuous = true;
    let speaking = false;
    app.innerHTML = `
      <div class="voice-stage">
        <div class="eyebrow">Voice Tutor · hands-free</div>
        <div class="voice-status" id="vStatus">Tap the mic to begin</div>
        <p class="voice-sub">Speak naturally. Your tutor listens, teaches in your native language, and replies by voice. Switch to Chat mode anytime.</p>
        <div class="wave" id="vWave"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="voice-orb-wrap" id="vWrap">
          <button type="button" class="voice-orb" id="vOrb" aria-label="Microphone">🎙</button>
          <div class="voice-ring"></div>
        </div>
        <div class="voice-transcript" id="vText">Your conversation will appear here.</div>
        <div class="voice-controls">
          <button class="btn btn-primary" type="button" id="vToggle">Start listening</button>
          <button class="btn btn-ghost" type="button" id="vInterrupt">Interrupt</button>
          <button class="btn btn-ghost" type="button" id="vChat">Chat mode</button>
          <button class="btn btn-ghost" type="button" id="vLessons">Lessons</button>
        </div>
        <p class="caption-live" id="vCap">Hands-free · Chrome / Edge recommended</p>
      </div>
    `;

    const status = document.getElementById('vStatus');
    const textEl = document.getElementById('vText');
    const wave = document.getElementById('vWave');
    const wrap = document.getElementById('vWrap');
    const orb = document.getElementById('vOrb');

    function setState(mode) {
      orb.classList.remove('listening', 'speaking');
      wrap.classList.remove('listening', 'speaking');
      wave.classList.remove('on');
      if (mode === 'listen') {
        orb.classList.add('listening'); wrap.classList.add('listening'); wave.classList.add('on');
        status.textContent = 'Listening…';
      } else if (mode === 'speak') {
        orb.classList.add('speaking'); wrap.classList.add('speaking'); wave.classList.add('on');
        status.textContent = 'Tutor is speaking…';
      } else if (mode === 'think') {
        status.textContent = 'Thinking…';
      } else {
        status.textContent = continuous ? 'Tap to pause' : 'Tap to speak';
      }
    }

    async function handleUtterance(utterance) {
      textEl.textContent = 'You: ' + utterance;
      setState('think');
      try {
        const r = await api('/chat', { method: 'POST', body: { message: utterance } });
        lastAi = r.reply || '';
        textEl.textContent = 'You: ' + utterance + '\n\nTutor: ' + lastAi;
        if (r.roadmapReady) toast('Roadmap ready — open Lessons when you like.');
        if (r.profile) me.profile = r.profile;
        speakReply(lastAi);
      } catch (e) {
        toast(e.message);
        setState('idle');
        if (continuous) startContinuous();
      }
    }

    function speakReply(text) {
      if (!window.speechSynthesis) {
        setState('idle');
        if (continuous) startContinuous();
        return;
      }
      window.speechSynthesis.cancel();
      speaking = true;
      setState('speak');
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.92;
      u.onend = () => {
        speaking = false;
        setState('idle');
        if (continuous) startContinuous();
      };
      u.onerror = () => {
        speaking = false;
        setState('idle');
        if (continuous) startContinuous();
      };
      window.speechSynthesis.speak(u);
    }

    function startContinuous() {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { toast('Use Chrome or Edge for voice.'); return; }
      if (speaking) return;
      if (recognition) try { recognition.stop(); } catch (e) {}
      recognition = new SR();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-IN';
      setState('listen');
      listening = true;
      recognition.onresult = (ev) => {
        let interim = '';
        let final = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) final += t;
          else interim += t;
        }
        if (interim) textEl.textContent = interim + '…';
        if (final.trim()) {
          listening = false;
          try { recognition.stop(); } catch (e) {}
          handleUtterance(final.trim());
        }
      };
      recognition.onerror = () => {
        listening = false;
        setState('idle');
      };
      recognition.onend = () => {
        listening = false;
        if (continuous && !speaking && !chatBusy) {
          /* wait for speak cycle */
        }
      };
      try { recognition.start(); } catch (e) { toast('Mic busy — tap again.'); }
    }

    function stopAll() {
      continuous = false;
      stopListen();
      stopSpeak();
      speaking = false;
      setState('idle');
      document.getElementById('vToggle').textContent = 'Start listening';
    }

    document.getElementById('vToggle').onclick = () => {
      if (listening || speaking || continuous) {
        stopAll();
      } else {
        continuous = true;
        document.getElementById('vToggle').textContent = 'Stop';
        startContinuous();
      }
    };
    orb.onclick = () => document.getElementById('vToggle').click();
    document.getElementById('vInterrupt').onclick = () => {
      stopSpeak();
      speaking = false;
      if (continuous) startContinuous();
      else setState('idle');
    };
    document.getElementById('vChat').onclick = () => go('/tutor/chat');
    document.getElementById('vLessons').onclick = () => go('/tutor/lessons');

    // Warm welcome by voice once
    try {
      const m = await api('/messages');
      const msgs = m.messages || [];
      const welcome = [...msgs].reverse().find((x) => x.role === 'assistant');
      if (welcome) {
        textEl.textContent = 'Tutor: ' + welcome.content;
        lastAi = welcome.content;
      }
    } catch (e) {}
  }

  async function renderDashboardHome() {
    if (!(await ensureAuth())) return;
    app.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    try {
      await loadMeta();
      await loadMe();
    } catch (e) {
      app.innerHTML = `<p class="lead">${esc(e.message)}</p>`;
      return;
    }
    if (!me.profile || !me.profile.onboarding_done) {
      go('/tutor/onboarding');
      return;
    }
    const p = me.profile;
    const s = p.scores || {};
    const next = me.stats?.nextLesson;
    app.innerHTML = `
      <div class="hero-tutor">
        <div class="eyebrow">Gulf Language Tutor</div>
        <h1>Welcome back, ${esc(p.name)}</h1>
        <p class="lead">Learning <strong>${esc(p.learning_language)}</strong> through ${esc(p.native_language)} · ${esc(p.occupation)}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn btn-primary" type="button" id="btnContinue">${next ? 'Continue: ' + esc(next.title) : 'Open lessons'}</button>
          <button class="btn btn-ghost" type="button" id="btnPractice">Practice with tutor</button>
        </div>
      </div>
      <div class="stats-row">
        <div class="stat"><div class="n">${p.xp || 0}</div><div class="l">XP</div></div>
        <div class="stat"><div class="n">${p.coins || 0}</div><div class="l">Coins</div></div>
        <div class="stat"><div class="n">${p.streak || 0}</div><div class="l">Day streak</div></div>
        <div class="stat"><div class="n">${me.stats?.lessonsCompleted || 0}</div><div class="l">Lessons</div></div>
        <div class="stat"><div class="n">${me.stats?.wordsLearned || 0}</div><div class="l">Words</div></div>
        <div class="stat"><div class="n">${esc(p.level)}</div><div class="l">Level</div></div>
      </div>
      <div class="dash-grid">
        <div class="panel">
          <div class="panel-head"><h2>Skill snapshot</h2></div>
          <div class="score-bars">
            ${scoreBar('Speaking', s.speaking)}
            ${scoreBar('Listening', s.listening)}
            ${scoreBar('Vocabulary', s.vocabulary)}
            ${scoreBar('Grammar', s.grammar)}
            ${scoreBar('Confidence', s.confidence)}
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Achievements</h2></div>
          <div class="chips">
            ${(me.achievements || []).length
              ? me.achievements.map((a) => `<span class="chip">${esc(a.title)}</span>`).join('')
              : '<span class="chip">Complete your first lesson</span>'}
          </div>
          <div style="margin-top:18px">
            <h3 style="margin-bottom:8px">Daily goal</h3>
            <p style="color:var(--ink-soft);font-size:14px">${p.daily_goal_min} minutes · Keep your streak alive.</p>
          </div>
          ${!p.assessment_done ? '<p style="margin-top:14px"><span class="badge sand">Assessment in progress</span> Chat with your tutor to finish your roadmap.</p>' : ''}
        </div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <h2>Your roadmap</h2>
          <button class="btn btn-sm btn-ghost" type="button" id="btnAllLessons">All lessons</button>
        </div>
        <div class="lesson-list">
          ${(me.lessons || []).slice(0, 6).map(lessonRow).join('') || '<p>Roadmap unlocks after assessment.</p>'}
        </div>
      </div>
    `;
    document.getElementById('btnContinue').onclick = () => {
      if (next && next.status !== 'locked') go('/tutor/lesson/' + next.id);
      else go('/tutor/lessons');
    };
    document.getElementById('btnPractice').onclick = () => go('/tutor');
    document.getElementById('btnAllLessons').onclick = () => go('/tutor/lessons');
    bindLessonClicks();
  }

  function scoreBar(label, val) {
    const v = Math.round(Number(val) || 0);
    return `<div class="score-row"><span>${esc(label)}</span><div class="bar-track"><div class="bar-fill" style="width:${v}%"></div></div><span>${v}</span></div>`;
  }
  function lessonRow(l) {
    const st = l.status === 'completed' ? 'completed' : l.status === 'locked' ? 'locked' : '';
    const badge = l.status === 'completed' ? '<span class="badge ok">Done</span>'
      : l.status === 'available' || l.status === 'in_progress' ? '<span class="badge sand">Ready</span>'
      : '<span class="badge">Locked</span>';
    return `<div class="lesson-card ${st}" data-lesson="${l.id}" data-status="${l.status}">
      <div class="lesson-num">${l.lesson_order}</div>
      <div style="flex:1;min-width:0">
        <strong>${esc(l.title)}</strong>
        ${l.title_native && l.title_native !== l.title ? `<div style="font-size:13px;color:var(--ink-soft)">${esc(l.title_native)}</div>` : ''}
      </div>
      ${badge}
    </div>`;
  }
  function bindLessonClicks() {
    document.querySelectorAll('[data-lesson]').forEach((el) => {
      el.onclick = () => {
        if (el.dataset.status === 'locked') return toast('Complete the previous lesson first.');
        go('/tutor/lesson/' + el.dataset.lesson);
      };
    });
  }

  // ---------- Onboarding ----------
  async function renderOnboarding() {
    if (!(await ensureAuth())) return;
    await loadMeta();
    const step = onboard.step;
    const titles = {
      1: 'Select your native language',
      2: 'Which Gulf language will you learn?',
      3: 'What is your occupation?',
      4: 'Current language level',
      5: 'Daily learning goal',
      6: 'Ready to start',
    };
    app.innerHTML = `
      <div class="onboard">
        <div class="eyebrow">Setup · Step ${step} of 6</div>
        <h1>${esc(titles[step])}</h1>
        <div class="steps">${[1,2,3,4,5,6].map((i) =>
          `<div class="step-dot ${i === step ? 'on' : i < step ? 'done' : ''}"></div>`
        ).join('')}</div>
        <div id="stepBody"></div>
        <div class="onboard-actions">
          <button class="btn btn-ghost" type="button" id="obBack" ${step === 1 ? 'disabled' : ''}>Back</button>
          <button class="btn btn-primary" type="button" id="obNext">${step === 6 ? 'Start learning' : 'Continue'}</button>
        </div>
      </div>
    `;
    const body = document.getElementById('stepBody');
    if (step === 1) body.innerHTML = choiceGrid(meta.nativeLanguages, onboard.native_language, (v) => { onboard.native_language = v; });
    if (step === 2) body.innerHTML = choiceGrid(meta.learningLanguages, onboard.learning_language, (v) => { onboard.learning_language = v; });
    if (step === 3) body.innerHTML = choiceGrid(meta.occupations, onboard.occupation, (v) => { onboard.occupation = v; });
    if (step === 4) body.innerHTML = choiceGrid(meta.levels, onboard.level, (v) => { onboard.level = v; });
    if (step === 5) {
      body.innerHTML = choiceGrid(meta.goals.map((g) => g + ' Minutes'), String(onboard.daily_goal_min) + ' Minutes', (v) => {
        onboard.daily_goal_min = parseInt(v, 10);
      });
    }
    if (step === 6) {
      body.innerHTML = `
        <div class="field"><label>Your name (for the tutor)</label>
          <input id="obName" value="${esc(onboard.name)}" placeholder="e.g. Kaif" /></div>
        <div class="panel" style="margin-top:8px">
          <p><strong>${esc(onboard.native_language)}</strong> → <strong>${esc(onboard.learning_language)}</strong></p>
          <p style="color:var(--ink-soft);margin-top:8px">${esc(onboard.occupation)} · ${esc(onboard.level)} · ${onboard.daily_goal_min} min/day</p>
          <p style="margin-top:12px;font-size:14px;color:var(--ink-soft)">Your tutor will greet you in your native language, then ask a few gentle questions before building your personal roadmap.</p>
        </div>
      `;
    }
    document.getElementById('obBack').onclick = () => { onboard.step = Math.max(1, step - 1); renderOnboarding(); };
    document.getElementById('obNext').onclick = async () => {
      if (step === 1 && !onboard.native_language) return toast('Choose a native language.');
      if (step === 2 && !onboard.learning_language) return toast('Choose a language to learn.');
      if (step === 3 && !onboard.occupation) return toast('Choose an occupation.');
      if (step === 6) {
        const nameEl = document.getElementById('obName');
        onboard.name = (nameEl?.value || '').trim();
        if (!onboard.name) return toast('Enter your name.');
        const btn = document.getElementById('obNext');
        btn.disabled = true;
        btn.textContent = 'Preparing…';
        try {
          await api('/onboarding', { method: 'POST', body: {
            name: onboard.name,
            native_language: onboard.native_language,
            learning_language: onboard.learning_language,
            occupation: onboard.occupation,
            level: onboard.level,
            daily_goal_min: onboard.daily_goal_min,
          }});
          toast('Welcome — your tutor is ready.');
          go('/tutor');
        } catch (e) {
          btn.disabled = false;
          btn.textContent = 'Start learning';
          toast(e.message);
        }
        return;
      }
      onboard.step = step + 1;
      renderOnboarding();
    };
  }

  function choiceGrid(items, selected, onPick) {
    const id = 'cg_' + Math.random().toString(36).slice(2);
    setTimeout(() => {
      document.querySelectorAll('#' + id + ' .choice').forEach((el) => {
        el.onclick = () => {
          document.querySelectorAll('#' + id + ' .choice').forEach((c) => c.classList.remove('selected'));
          el.classList.add('selected');
          onPick(el.dataset.v);
        };
      });
    }, 0);
    return `<div class="choice-grid" id="${id}">${items.map((item) => {
      const v = String(item);
      return `<button type="button" class="choice ${v === String(selected) ? 'selected' : ''}" data-v="${esc(v)}">${esc(v)}</button>`;
    }).join('')}</div>`;
  }

  // ---------- Lessons list ----------
  async function renderLessons() {
    if (!(await ensureAuth())) return;
    app.innerHTML = '<div class="skeleton"></div>';
    await loadMe();
    if (!me.profile?.onboarding_done) { go('/tutor/onboarding'); return; }
    app.innerHTML = `
      <div class="eyebrow">Curriculum</div>
      <h1>Your lessons</h1>
      <p class="lead">One concept at a time — script, meaning, pronunciation, practice, and a short quiz.</p>
      <div class="lesson-list">${(me.lessons || []).map(lessonRow).join('') || '<p>Finish the short assessment chat to unlock your roadmap.</p>'}</div>
      ${!(me.lessons || []).length ? '<button class="btn btn-primary" type="button" id="toChat">Talk to tutor</button>' : ''}
    `;
    bindLessonClicks();
    const tc = document.getElementById('toChat');
    if (tc) tc.onclick = () => go('/tutor/chat');
  }

  // ---------- Lesson detail ----------
  async function renderLesson(id) {
    if (!(await ensureAuth())) return;
    app.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    let data;
    try {
      data = await api('/lessons/' + id);
    } catch (e) {
      app.innerHTML = `<p>${esc(e.message)}</p><button class="btn btn-ghost" onclick="history.back()">Back</button>`;
      return;
    }
    const L = data.lesson;
    const C = L.content || {};
    const words = C.words || [];
    app.innerHTML = `
      <button class="btn btn-sm btn-ghost" type="button" id="backLessons">← Lessons</button>
      <div class="eyebrow" style="margin-top:16px">Lesson ${L.lesson_order}</div>
      <h1>${esc(L.title)}</h1>
      <p class="lead">${esc(C.introduction_native || '')}</p>

      <div class="panel">
        <h2>Words & meanings</h2>
        ${words.map((w, i) => wordBlock(w, i)).join('') || '<p>No words yet.</p>'}
      </div>

      <div class="panel">
        <h2>Teacher explanation</h2>
        <p style="white-space:pre-wrap">${esc(C.explanation_native || '')}</p>
      </div>

      <div class="panel">
        <h2>Exercises</h2>
        ${(C.exercises || []).map((ex, i) => `
          <div style="margin-bottom:12px">
            <p><strong>${i + 1}.</strong> ${esc(ex.prompt_native)}</p>
            <input class="field" style="width:100%;padding:10px;margin-top:6px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)" data-ex="${i}" placeholder="Your answer…" />
          </div>
        `).join('') || '<p>Practice aloud with the words above.</p>'}
      </div>

      <div class="panel">
        <h2>Mini quiz</h2>
        <div id="quizArea">${(C.quiz || []).map((q, qi) => `
          <div style="margin-bottom:16px" data-quiz="${qi}">
            <p style="margin-bottom:8px"><strong>${esc(q.question_native)}</strong></p>
            ${(q.options || []).map((opt, oi) =>
              `<button type="button" class="quiz-opt" data-qi="${qi}" data-oi="${oi}" data-ans="${q.answer_index}">${esc(opt)}</button>`
            ).join('')}
          </div>
        `).join('') || '<p>No quiz for this lesson.</p>'}</div>
      </div>

      ${C.roleplay ? `
      <div class="panel">
        <h2>Role play · ${esc(C.roleplay.scene || '')}</h2>
        ${(C.roleplay.lines || []).map((ln) =>
          `<p style="margin:6px 0"><strong>${esc(ln.speaker)}:</strong> ${esc(ln.text)}
           <button class="btn btn-sm btn-ghost" type="button" data-speak="${esc(ln.text)}">▶</button></p>`
        ).join('')}
      </div>` : ''}

      <div class="panel">
        <h2>Revision</h2>
        <p>${esc(C.revision_native || '')}</p>
        <h3 style="margin-top:14px">Homework</h3>
        <p>${esc(C.homework_native || '')}</p>
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">
        <button class="btn btn-primary" type="button" id="completeLesson">Mark complete · earn XP</button>
        <button class="btn btn-ghost" type="button" id="askTutor">Ask tutor about this</button>
        <button class="btn btn-ghost" type="button" id="dlLesson">Download lesson</button>
      </div>
      <div id="pronPanel"></div>
    `;

    document.getElementById('backLessons').onclick = () => go('/tutor/lessons');
    document.getElementById('completeLesson').onclick = async () => {
      try {
        await api('/lessons/' + id + '/complete', { method: 'POST', body: {} });
        toast('Lesson complete — great work!');
        go('/tutor');
      } catch (e) { toast(e.message); }
    };
    document.getElementById('askTutor').onclick = () => go('/tutor/chat');
    document.getElementById('dlLesson').onclick = () => {
      const blob = new Blob([JSON.stringify({ lesson: L.title, content: C }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'lesson-' + L.lesson_order + '.json';
      a.click();
    };
    document.querySelectorAll('[data-speak]').forEach((b) => {
      b.onclick = () => speak(b.getAttribute('data-speak'), 0.85);
    });
    document.querySelectorAll('.quiz-opt').forEach((b) => {
      b.onclick = () => {
        const ans = Number(b.dataset.ans);
        const oi = Number(b.dataset.oi);
        const parent = b.closest('[data-quiz]');
        parent.querySelectorAll('.quiz-opt').forEach((x) => {
          x.classList.remove('correct', 'wrong');
          if (Number(x.dataset.oi) === ans) x.classList.add('correct');
        });
        if (oi !== ans) b.classList.add('wrong');
        else toast('Correct!');
      };
    });
    bindWordActions(words);
  }

  function wordBlock(w, i) {
    const script = w.script || w.term || '';
    return `<div class="word-card" data-wi="${i}">
      <div style="font-size:13px;color:var(--ink-soft);font-weight:600">${esc(w.meaning_native || '')} · ${esc(w.meaning_en || '')}</div>
      <div class="word-script">${esc(script)}</div>
      <div class="word-trans">${esc(w.transliteration || '')}</div>
      <p style="font-size:13.5px;margin-top:8px;color:var(--ink-soft)">${esc(w.pronunciation_tip || '')}</p>
      ${w.example_target ? `<p style="margin-top:8px"><em>${esc(w.example_target)}</em> — ${esc(w.example_native || '')}</p>` : ''}
      <div class="word-actions">
        <button class="btn btn-sm btn-sand" type="button" data-tts="${esc(script)}" data-rate="0.85">Audio</button>
        <button class="btn btn-sm btn-ghost" type="button" data-tts="${esc(script)}" data-rate="0.6">Slow</button>
        <button class="btn btn-sm btn-ghost" type="button" data-tts="${esc(script)}" data-rate="1.15">Fast</button>
        <button class="btn btn-sm btn-ghost" type="button" data-practice="${esc(w.transliteration || script)}">Practice mic</button>
        <button class="btn btn-sm btn-ghost" type="button" data-bookmark="${i}">Bookmark</button>
      </div>
    </div>`;
  }

  function bindWordActions(words) {
    document.querySelectorAll('[data-tts]').forEach((b) => {
      b.onclick = () => speak(b.getAttribute('data-tts'), Number(b.dataset.rate) || 0.9);
    });
    document.querySelectorAll('[data-practice]').forEach((b) => {
      b.onclick = () => {
        const phrase = b.getAttribute('data-practice');
        toast('Speak now…');
        startListen(async (transcript) => {
          try {
            const r = await api('/pronunciation', { method: 'POST', body: { phrase, transcript } });
            showPron(r.score);
          } catch (e) { toast(e.message); }
        });
      };
    });
    document.querySelectorAll('[data-bookmark]').forEach((b) => {
      b.onclick = () => {
        const w = words[Number(b.dataset.bookmark)];
        bookmarks[w.term || w.script] = w;
        localStorage.setItem('ic_tutor_bookmarks', JSON.stringify(bookmarks));
        toast('Bookmarked');
      };
    });
  }

  function showPron(score) {
    const el = document.getElementById('pronPanel');
    if (!el || !score) return;
    el.innerHTML = `<div class="panel pron-result">
      <h3>Pronunciation analysis</h3>
      <div class="pron-scores">
        <div><div class="v">${Math.round(score.overall || 0)}</div><div>Overall</div></div>
        <div><div class="v">${Math.round(score.fluency || 0)}</div><div>Fluency</div></div>
        <div><div class="v">${Math.round(score.confidence || 0)}</div><div>Confidence</div></div>
        <div><div class="v">${Math.round(score.accuracy || 0)}</div><div>Accuracy</div></div>
      </div>
      <p><strong>Improve:</strong> ${(score.words_to_improve || []).map(esc).join(', ') || '—'}</p>
      <p><strong>Target:</strong> ${esc(score.correct_pronunciation || '')}</p>
      <p>${esc(score.suggestion_native || '')}</p>
      <button class="btn btn-sm btn-primary" type="button" id="tryAgainPron">Try again</button>
    </div>`;
    document.getElementById('tryAgainPron').onclick = () => toast('Tap Practice mic on a word to try again.');
  }

  // ---------- Chat ----------
  async function renderChat() {
    if (!(await ensureAuth())) return;
    app.innerHTML = '<div class="skeleton" style="height:400px"></div>';
    await loadMe();
    if (!me.profile?.onboarding_done) { go('/tutor/onboarding'); return; }
    let messages = [];
    try {
      const m = await api('/messages');
      messages = m.messages || [];
    } catch (e) { /* empty */ }

    app.classList.add('wrap-chat');
    app.innerHTML = `
      <div class="chat-layout">
        <aside class="chat-side">
          <h3 style="margin-bottom:12px">Tools</h3>
          <button class="btn btn-sm btn-ghost" style="width:100%;margin-bottom:8px" type="button" data-tool="explain">Explain again</button>
          <button class="btn btn-sm btn-ghost" style="width:100%;margin-bottom:8px" type="button" data-tool="grammar">Grammar tip</button>
          <button class="btn btn-sm btn-ghost" style="width:100%;margin-bottom:8px" type="button" data-tool="vocab">Vocabulary</button>
          <button class="btn btn-sm btn-ghost" style="width:100%;margin-bottom:8px" type="button" data-tool="practice">Practice phrase</button>
          <button class="btn btn-sm btn-ghost" style="width:100%;margin-bottom:8px" type="button" data-tool="roleplay">Role play</button>
          <hr style="border:none;border-top:1px solid var(--line);margin:14px 0">
          <p style="font-size:12px;color:var(--ink-soft)">Phase: ${me.profile.assessment_done ? 'Lessons & practice' : 'Getting to know you'}</p>
        </aside>
        <div class="chat-main">
          <div class="chat-toolbar">
            <button class="btn btn-sm btn-ghost" type="button" id="btnSpeakLast">Speaker</button>
            <button class="btn btn-sm btn-ghost" type="button" id="btnSlowLast">Slow audio</button>
            <button class="btn btn-sm btn-ghost" type="button" id="btnStopAudio">Stop</button>
            <button class="btn btn-sm btn-ghost" type="button" id="btnNotes">Notes</button>
          </div>
          <div class="chat-msgs" id="chatMsgs"></div>
          <div class="chat-input">
            <button class="btn-icon" type="button" data-mic title="Voice input" id="micBtn">🎙</button>
            <textarea id="chatText" rows="1" placeholder="Type your reply…"></textarea>
            <button class="btn btn-primary" type="button" id="sendBtn">Send</button>
          </div>
        </div>
      </div>
    `;
    const box = document.getElementById('chatMsgs');
    function paint() {
      box.innerHTML = messages.map((m) => `
        <div class="msg ${m.role === 'user' ? 'user' : 'ai'}">
          <div class="meta">${m.role === 'user' ? 'You' : 'Tutor'}${m.phase ? ' · ' + esc(m.phase) : ''}</div>
          ${esc(m.content)}
        </div>
      `).join('');
      box.scrollTop = box.scrollHeight;
    }
    paint();

    async function send(text) {
      text = String(text || '').trim();
      if (!text || chatBusy) return;
      chatBusy = true;
      document.getElementById('sendBtn').disabled = true;
      messages.push({ role: 'user', content: text });
      paint();
      box.insertAdjacentHTML('beforeend', '<div class="typing" id="typing">Tutor is thinking<span>.</span><span>.</span><span>.</span></div>');
      box.scrollTop = box.scrollHeight;
      try {
        const r = await api('/chat', { method: 'POST', body: { message: text } });
        messages = r.messages || messages.concat([{ role: 'assistant', content: r.reply }]);
        if (r.roadmapReady) toast('Your personalized roadmap is ready!');
        if (r.profile) me.profile = r.profile;
      } catch (e) {
        toast(e.message);
        messages.push({ role: 'assistant', content: 'Sorry — I had trouble responding. Please try again.' });
      }
      chatBusy = false;
      document.getElementById('sendBtn').disabled = false;
      paint();
    }

    document.getElementById('sendBtn').onclick = () => {
      const t = document.getElementById('chatText');
      const v = t.value;
      t.value = '';
      send(v);
    };
    document.getElementById('chatText').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        document.getElementById('sendBtn').click();
      }
    };
    document.getElementById('micBtn').onclick = () => {
      if (listening) { stopListen(); return; }
      startListen((t) => {
        document.getElementById('chatText').value = t;
        send(t);
      });
    };
    document.getElementById('btnSpeakLast').onclick = () => {
      const last = [...messages].reverse().find((m) => m.role === 'assistant');
      if (last) speak(last.content, 0.9);
    };
    document.getElementById('btnSlowLast').onclick = () => {
      const last = [...messages].reverse().find((m) => m.role === 'assistant');
      if (last) speak(last.content, 0.65);
    };
    document.getElementById('btnStopAudio').onclick = stopSpeak;
    document.getElementById('btnNotes').onclick = () => {
      const n = prompt('Lesson notes', notes.general || '');
      if (n != null) {
        notes.general = n;
        localStorage.setItem('ic_tutor_notes', JSON.stringify(notes));
        toast('Notes saved');
      }
    };
    document.querySelectorAll('[data-tool]').forEach((b) => {
      b.onclick = () => {
        const map = {
          explain: 'Please explain the last concept again, more simply.',
          grammar: 'Give me one small grammar tip for beginners.',
          vocab: 'Teach me 2 useful workplace words for my job.',
          practice: 'Give me one short phrase to practice aloud.',
          roleplay: 'Start a short roleplay for my job situation.',
        };
        send(map[b.dataset.tool]);
      };
    });
  }

  // ---------- Chrome ----------
  document.getElementById('authBtn').onclick = () => {
    if (!token) redirectLogin();
    else if (confirm('Log out of IndusCadre on this device?')) {
      localStorage.removeItem('ic_token');
      location.href = '/';
    }
  };
  document.getElementById('themeBtn').onclick = () => {
    document.body.classList.toggle('dark');
    localStorage.setItem('ic_tutor_dark', document.body.classList.contains('dark') ? '1' : '0');
  };
  window.addEventListener('popstate', route);
  window.addEventListener('online', () => {
    document.getElementById('netBanner').classList.remove('show');
  });
  window.addEventListener('offline', () => {
    const b = document.getElementById('netBanner');
    b.textContent = 'You are offline — chat needs a connection.';
    b.classList.add('show');
  });

  if (window.speechSynthesis) window.speechSynthesis.getVoices();
  route();
})();
