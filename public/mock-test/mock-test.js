/* IndusCadre Mock Test SPA — extends existing JWT auth (ic_token). */
(function () {
  const API_ROOT = (window.IC_CONFIG && window.IC_CONFIG.API_BASE) || '';
  const API = API_ROOT + '/api/mock-tests';
  const app = document.getElementById('app');
  let token = null;
  try { token = localStorage.getItem('ic_token'); } catch (e) {}
  let meta = null;
  let examState = null;
  let currentIdx = 0;
  let heartbeatTimer = null;
  let saveQueue = Promise.resolve();
  let fontScale = 1;
  let integrityBound = false;

  function authHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = 'Bearer ' + token;
    return h;
  }
  async function api(path, opts = {}) {
    const res = await fetch(API + path, {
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
    setTimeout(() => el.classList.remove('show'), 2600);
  }
  function modal(title, body, buttons) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').textContent = body;
    const actions = document.getElementById('modalActions');
    actions.innerHTML = '';
    (buttons || [{ label: 'OK', primary: true }]).forEach((b) => {
      const btn = document.createElement('button');
      btn.className = 'btn ' + (b.primary ? 'btn-primary' : b.danger ? 'btn-danger' : 'btn-ghost');
      btn.type = 'button';
      btn.textContent = b.label;
      btn.onclick = () => {
        document.getElementById('modal').classList.remove('open');
        if (b.onClick) b.onClick();
      };
      actions.appendChild(btn);
    });
    document.getElementById('modal').classList.add('open');
  }
  function fmtTime(sec) {
    if (sec == null) return 'Practice';
    sec = Math.max(0, Math.floor(sec));
    const h = String(Math.floor(sec / 3600)).padStart(2, '0');
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return h + ':' + m + ':' + s;
  }
  function route() {
    const path = location.pathname.replace(/\/$/, '') || '/mock-test';
    document.querySelectorAll('[data-nav]').forEach((a) => {
      a.classList.toggle('active', path === a.getAttribute('href') || (a.dataset.nav === 'home' && path === '/mock-test'));
    });
    if (path === '/mock-test' || path === '/mock-test/') return renderHome();
    if (path === '/mock-test/history') return renderHistory();
    if (path === '/mock-test/practice') return renderHome(true);
    if (path === '/mock-test/admin') return renderAdmin();
    const instr = path.match(/^\/mock-test\/instructions\/(\d+)$/);
    if (instr) return renderInstructions(instr[1]);
    const attempt = path.match(/^\/mock-test\/attempt\/(\d+)$/);
    if (attempt) return startExamShell(attempt[1]);
    const result = path.match(/^\/mock-test\/result\/(\d+)$/);
    if (result) return renderResult(result[1]);
    const review = path.match(/^\/mock-test\/review\/(\d+)$/);
    if (review) return renderReview(review[1]);
    const exam = path.match(/^\/mock-test\/exams\/([^/]+)$/);
    if (exam) return renderExamDetail(decodeURIComponent(exam[1]));
    app.innerHTML = '<p>Page not found. <a href="/mock-test">Back</a></p>';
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

  async function renderHome(practiceDefault) {
    if (!(await ensureAuth())) return;
    document.getElementById('examShell').classList.remove('active');
    document.getElementById('siteChrome').style.display = '';
    const m = await loadMeta();
    let dash = { summary: {}, resumable: [], recommended: [], attempts: [] };
    try { dash = await api('/dashboard'); } catch (e) { /* ignore */ }

    app.innerHTML = `
      <div class="eyebrow">Computer-based preparation</div>
      <h1>Mock Test centre</h1>
      <p class="lead">Practice licensing-style computer-based exams with a professional timer, question palette, and integrity controls. This is a preparation tool — not affiliated with any official testing vendor.</p>
      <div class="stats-row">
        <div class="stat"><div class="n">${dash.summary.totalAttempts || 0}</div><div class="l">Attempts</div></div>
        <div class="stat"><div class="n">${dash.summary.completed || 0}</div><div class="l">Completed</div></div>
        <div class="stat"><div class="n">${dash.summary.averagePercent || 0}%</div><div class="l">Avg score</div></div>
        <div class="stat"><div class="n">${dash.summary.passCount || 0}</div><div class="l">Passes</div></div>
      </div>
      ${dash.resumable?.length ? `<div class="panel"><h3>Resume incomplete test</h3><p style="color:var(--ink-soft);margin:8px 0 12px">You have an in-progress attempt.</p>
        <button class="btn btn-primary" id="btnResume">Resume Test #${dash.resumable[0].id}</button></div>` : ''}
      <div class="grid-filters" id="filters">
        <div class="field"><label>Country</label><select id="fCountry"><option value="">All</option>${m.countries.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}</select></div>
        <div class="field"><label>Profession</label><select id="fProf"><option value="">All</option>${m.professions.map(p => `<option value="${p.id}" data-c="${p.country_id || ''}">${p.name}</option>`).join('')}</select></div>
        <div class="field"><label>Job role</label><select id="fRole"><option value="">All</option>${m.jobRoles.map(j => `<option value="${j.id}" data-p="${j.profession_id}">${j.name}</option>`).join('')}</select></div>
        <div class="field"><label>Search</label><input id="fQ" placeholder="Exam name…"></div>
        <div class="field"><label>Difficulty focus</label><select id="fDiff"><option value="">Balanced</option><option>easy</option><option>medium</option><option>hard</option></select></div>
        <div class="field"><label>Questions</label><select id="fCount">${m.questionCounts.map(n => `<option value="${n}" ${n === 10 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div class="field"><label>Duration (min)</label><select id="fDur">${m.durations.map(n => `<option value="${n}" ${n === 30 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div class="field"><label>Test type</label><select id="fType"><option value="full">Full mock</option><option value="sectional">Sectional</option><option value="practice" ${practiceDefault ? 'selected' : ''}>Practice mode</option></select></div>
      </div>
      <div style="display:flex;gap:10px;margin-bottom:18px;flex-wrap:wrap">
        <button class="btn btn-primary" id="btnFilter">Apply filters</button>
        <button class="btn btn-ghost" id="btnRefresh">Refresh list</button>
      </div>
      <h2 style="margin-bottom:12px">Available exams</h2>
      <div class="exam-grid" id="examGrid"><p>Loading…</p></div>
      <h2 style="margin:28px 0 12px">Recommended</h2>
      <div class="exam-grid" id="recGrid"></div>
    `;

    document.getElementById('btnResume')?.addEventListener('click', () => {
      go('/mock-test/attempt/' + dash.resumable[0].id);
    });
    document.getElementById('btnFilter').onclick = loadExams;
    document.getElementById('btnRefresh').onclick = loadExams;
    document.getElementById('fCountry').onchange = () => filterDependent();
    document.getElementById('fProf').onchange = () => filterDependent();
    filterDependent();
    loadExams();
    document.getElementById('recGrid').innerHTML = (dash.recommended || []).map(examCard).join('') || '<p style="color:var(--ink-faint)">No recommendations yet.</p>';
    bindExamCards(document.getElementById('recGrid'));
  }

  function filterDependent() {
    const c = document.getElementById('fCountry').value;
    const p = document.getElementById('fProf').value;
    document.querySelectorAll('#fProf option').forEach((o) => {
      if (!o.value) return;
      o.hidden = c && o.dataset.c && o.dataset.c !== c;
    });
    document.querySelectorAll('#fRole option').forEach((o) => {
      if (!o.value) return;
      o.hidden = p && o.dataset.p !== p;
    });
  }

  function examCard(e) {
    return `<article class="exam-card" data-slug="${e.slug}" data-id="${e.id}">
      <h3>${escapeHtml(e.name)}</h3>
      <div class="meta">${escapeHtml(e.country_name || '')} · ${escapeHtml(e.profession_name || '')} · ${e.default_duration_min || 60} min</div>
      <p>${escapeHtml((e.description || '').slice(0, 140))}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary btn-open" type="button">Open</button>
        <button class="btn btn-ghost btn-start" type="button">Start Mock Test</button>
        <button class="btn btn-ghost btn-prac" type="button">Practice Mode</button>
      </div>
    </article>`;
  }

  async function loadExams() {
    const qs = new URLSearchParams();
    const c = document.getElementById('fCountry')?.value;
    const p = document.getElementById('fProf')?.value;
    const r = document.getElementById('fRole')?.value;
    const q = document.getElementById('fQ')?.value;
    if (c) qs.set('country_id', c);
    if (p) qs.set('profession_id', p);
    if (r) qs.set('job_role_id', r);
    if (q) qs.set('q', q);
    const data = await api('/exams?' + qs.toString());
    const grid = document.getElementById('examGrid');
    grid.innerHTML = data.exams.length ? data.exams.map(examCard).join('') : '<p>No exams match these filters.</p>';
    bindExamCards(grid);
  }

  function bindExamCards(root) {
    root.querySelectorAll('.exam-card').forEach((card) => {
      card.querySelector('.btn-open').onclick = () => go('/mock-test/exams/' + card.dataset.slug);
      card.querySelector('.btn-start').onclick = () => createAttempt(card.dataset.id, 'mock');
      card.querySelector('.btn-prac').onclick = () => createAttempt(card.dataset.id, 'practice');
    });
  }

  async function createAttempt(examId, mode) {
    const body = {
      exam_id: Number(examId),
      mode,
      question_count: Number(document.getElementById('fCount')?.value || 10),
      duration_min: Number(document.getElementById('fDur')?.value || 30),
      difficulty: document.getElementById('fDiff')?.value || '',
      use_timer: mode === 'mock',
    };
    try {
      const data = await api('/attempts', { method: 'POST', body });
      go('/mock-test/instructions/' + data.attemptId);
    } catch (err) {
      modal('Could not start', err.message);
    }
  }

  async function renderExamDetail(slug) {
    if (!(await ensureAuth())) return;
    const data = await api('/exams/' + encodeURIComponent(slug));
    const e = data.exam;
    app.innerHTML = `
      <a href="/mock-test" style="color:var(--sand-deep)">← All exams</a>
      <h1 style="margin-top:12px">${escapeHtml(e.name)}</h1>
      <p class="lead">${escapeHtml(e.description || '')}</p>
      <div class="panel">
        <div class="meta" style="margin-bottom:10px">${escapeHtml(e.country_name || '')} · ${escapeHtml(e.profession_name || '')} · ${escapeHtml(e.certification || '')}</div>
        <p>Bank size: <strong>${data.questionBankSize}</strong> approved questions · Passing: <strong>${e.passing_percent}%</strong> · Calculator: <strong>${e.calculator_type}</strong></p>
        <h3 style="margin:16px 0 8px">Templates</h3>
        <div class="exam-grid">
          ${data.templates.map(t => `<div class="exam-card"><h3>${escapeHtml(t.name)}</h3>
            <div class="meta">${t.total_questions} Q · ${t.duration_min} min · ${t.test_type}</div>
            <button class="btn btn-primary" data-tid="${t.id}" data-eid="${e.id}">Start with template</button></div>`).join('') || '<p>No templates — use filters on home to start ad-hoc.</p>'}
        </div>
      </div>`;
    app.querySelectorAll('[data-tid]').forEach((btn) => {
      btn.onclick = async () => {
        const data2 = await api('/attempts', {
          method: 'POST',
          body: { exam_id: Number(btn.dataset.eid), template_id: Number(btn.dataset.tid), mode: 'mock' },
        });
        go('/mock-test/instructions/' + data2.attemptId);
      };
    });
  }

  async function renderInstructions(attemptId) {
    if (!(await ensureAuth())) return;
    const data = await api('/attempts/' + attemptId);
    if (data.status === 'in_progress') return go('/mock-test/attempt/' + attemptId);
    if (data.status === 'submitted') return go('/mock-test/result/' + attemptId);
    const checks = runSystemChecks(data);
    app.innerHTML = `
      <div class="eyebrow">Before you begin</div>
      <h1>Exam instructions</h1>
      <div class="panel">
        <h3>${escapeHtml(data.exam?.name || 'Mock test')}</h3>
        <ul style="margin:12px 0 0 18px;color:var(--ink-soft);line-height:1.7">
          <li>Questions: <strong>${data.totalQuestions}</strong></li>
          <li>Duration: <strong>${data.durationSec ? Math.round(data.durationSec / 60) + ' minutes' : 'Untimed (practice)'}</strong></li>
          <li>Passing score: <strong>${data.passingPercent}%</strong></li>
          <li>Negative marking: <strong>${data.negativeMarking ? 'Yes (where configured)' : 'No'}</strong></li>
          <li>Calculator: <strong>${data.calculatorType}</strong></li>
          <li>Full-screen required: <strong>${data.fullscreenRequired ? 'Yes' : 'No'}</strong></li>
          <li>Integrity warnings allowed: <strong>${data.maxWarnings}</strong> (then auto-submit)</li>
        </ul>
        <h3 style="margin:18px 0 8px">Rules</h3>
        <pre style="white-space:pre-wrap;font-family:var(--font-body);color:var(--ink-soft);font-size:14.5px">${escapeHtml(data.instructions || '')}</pre>
        <p style="margin-top:12px;font-size:13px;color:var(--ink-faint)">Browser-level controls reduce some cheating vectors but cannot stop OS screenshots, external recorders, extensions, or secondary devices.</p>
      </div>
      <div class="panel">
        <h3>System readiness</h3>
        <div class="check-list" id="checkList">
          ${checks.map(c => `<div class="check-row"><span>${c.label}</span><span class="st ${c.status}">${c.status}</span></div>`).join('')}
        </div>
      </div>
      <label class="declare"><input type="checkbox" id="declare"><span>I have read and understood the examination instructions and candidate declaration.</span></label>
      <button class="btn btn-primary" id="btnBegin" disabled>Begin Test</button>
      <button class="btn btn-ghost" id="btnBackHome" style="margin-left:8px">Cancel</button>
    `;
    const begin = document.getElementById('btnBegin');
    document.getElementById('declare').onchange = (e) => { begin.disabled = !e.target.checked; };
    document.getElementById('btnBackHome').onclick = () => go('/mock-test');
    begin.onclick = async () => {
      try {
        if (data.fullscreenRequired) {
          try { await document.documentElement.requestFullscreen(); } catch (e) { /* warn later */ }
        }
        await api('/attempts/' + attemptId + '/begin', { method: 'POST', body: { accepted_declaration: true } });
        go('/mock-test/attempt/' + attemptId);
      } catch (err) {
        modal('Cannot begin', err.message);
      }
    };
  }

  function runSystemChecks(data) {
    const checks = [];
    checks.push({ label: 'Supported browser (modern Chromium/Firefox/Safari)', status: 'pass' });
    checks.push({ label: 'JavaScript enabled', status: 'pass' });
    let storage = 'pass';
    try { localStorage.setItem('_mt', '1'); localStorage.removeItem('_mt'); } catch (e) { storage = 'fail'; }
    checks.push({ label: 'Local storage / cookies available', status: storage });
    checks.push({
      label: 'Screen resolution (≥1024×600 recommended)',
      status: (window.innerWidth >= 1024 && window.innerHeight >= 600) ? 'pass' : 'warn',
    });
    checks.push({
      label: 'Fullscreen API',
      status: document.documentElement.requestFullscreen ? 'pass' : (data.fullscreenRequired ? 'fail' : 'warn'),
    });
    checks.push({ label: 'Network status', status: navigator.onLine ? 'pass' : 'fail' });
    checks.push({ label: 'Page Visibility API', status: typeof document.hidden === 'boolean' ? 'pass' : 'warn' });
    checks.push({ label: 'Keyboard events', status: 'pass' });
    checks.push({ label: 'Session token present', status: token ? 'pass' : 'fail' });
    return checks;
  }

  async function startExamShell(attemptId) {
    if (!(await ensureAuth())) return;
    document.getElementById('siteChrome').style.display = 'none';
    app.innerHTML = '';
    try {
      const data = await api('/attempts/' + attemptId);
      if (data.status === 'submitted') return go('/mock-test/result/' + attemptId);
      if (data.status === 'created') return go('/mock-test/instructions/' + attemptId);
      examState = data;
      currentIdx = Math.max(0, data.questions.findIndex((q) => !q.answer.visited));
      if (currentIdx < 0) currentIdx = 0;
      document.getElementById('examShell').classList.add('active');
      document.getElementById('examNameHdr').textContent = data.exam.name;
      document.getElementById('examCandHdr').textContent =
        (data.candidate.name || 'Candidate') + ' · Attempt #' + data.attemptId + ' · Session ' + (data.sessionId || '').slice(0, 8);
      renderWatermark(data.watermark);
      renderQuestion();
      renderPalette();
      bindExamChrome();
      bindIntegrity(data);
      startHeartbeat();
      updateTimerDisplay(data.remainingSec);
      if (data.exam.fullscreenRequired && !document.fullscreenElement) {
        try { await document.documentElement.requestFullscreen(); } catch (e) {
          reportIntegrity('exit_fullscreen', { note: 'fullscreen_unavailable_at_start' });
        }
      }
    } catch (err) {
      document.getElementById('siteChrome').style.display = '';
      modal('Error', err.message, [{ label: 'Home', primary: true, onClick: () => go('/mock-test') }]);
    }
  }

  function renderWatermark(wm) {
    const el = document.getElementById('wm');
    el.innerHTML = '';
    const text = `UID ${wm.userId} · ATT ${wm.attemptId} · ${wm.at}`;
    for (let i = 0; i < 18; i++) {
      const s = document.createElement('span');
      s.textContent = text;
      s.style.left = ((i % 3) * 35 + 5) + '%';
      s.style.top = (Math.floor(i / 3) * 18 + 4) + '%';
      el.appendChild(s);
    }
  }

  function qStatus(q) {
    const answered = q.answer.selected != null || (q.answer.text != null && String(q.answer.text).trim() !== '');
    if (answered && q.answer.markedReview) return 'both';
    if (q.answer.markedReview) return 'mark';
    if (answered) return 'ans';
    if (q.answer.visited) return 'visit';
    return 'not';
  }

  function renderPalette() {
    const pal = document.getElementById('palette');
    pal.innerHTML = examState.questions.map((q, i) =>
      `<button type="button" data-status="${qStatus(q)}" class="${i === currentIdx ? 'current' : ''}" aria-label="Question ${q.order} ${qStatus(q)}">${q.order}</button>`
    ).join('');
    pal.querySelectorAll('button').forEach((btn, i) => {
      btn.onclick = () => { persistCurrent(); currentIdx = i; renderQuestion(); renderPalette(); };
    });
  }

  function renderQuestion() {
    const q = examState.questions[currentIdx];
    q.answer.visited = true;
    const card = document.getElementById('qCard');
    const isMulti = q.type === 'multiple_select';
    const isNumeric = q.type === 'numeric';
    const selected = q.answer.selected;
    const selectedArr = Array.isArray(selected) ? selected : (selected != null ? [selected] : []);

    card.innerHTML = `
      <div class="q-num">Question ${q.order} of ${examState.questions.length} · ${q.type.replace('_', ' ')} · ${q.marks} mark(s)</div>
      <div class="q-text" style="font-size:${17 * fontScale}px">${escapeHtml(q.text)}</div>
      ${isNumeric ? `<div class="field"><label>Your answer</label><input id="numAns" inputmode="decimal" value="${escapeHtml(q.answer.text || '')}"></div>` : `
      <div class="opts" role="group" aria-label="Answer options">
        ${q.options.map((o) => {
          const checked = selectedArr.includes(o.label);
          return `<label class="opt ${checked ? 'sel' : ''}"><input type="${isMulti ? 'checkbox' : 'radio'}" name="opt" value="${o.label}" ${checked ? 'checked' : ''}><span><strong>${o.label}.</strong> ${escapeHtml(o.text)}</span></label>`;
        }).join('')}
      </div>`}
      <div id="practiceFeedback"></div>
      <div class="q-actions">
        <button class="btn btn-ghost" type="button" id="btnPrev" ${currentIdx === 0 ? 'disabled' : ''}>Previous</button>
        <button class="btn btn-primary" type="button" id="btnNext">Save &amp; Next</button>
        <button class="btn btn-ghost" type="button" id="btnClear">Clear Response</button>
        <button class="btn btn-ghost" type="button" id="btnMark">${q.answer.markedReview ? 'Unmark review' : 'Mark for Review'}</button>
        <button class="btn btn-ghost" type="button" id="btnReport">Report Question</button>
      </div>
    `;
    card.querySelectorAll('.opt input').forEach((inp) => {
      inp.onchange = () => {
        if (isMulti) {
          q.answer.selected = [...card.querySelectorAll('.opt input:checked')].map((x) => x.value);
        } else {
          q.answer.selected = inp.value;
        }
        card.querySelectorAll('.opt').forEach((lab) => lab.classList.toggle('sel', lab.querySelector('input').checked));
        queueSave(q);
        renderPalette();
      };
    });
    document.getElementById('numAns')?.addEventListener('change', (e) => {
      q.answer.text = e.target.value;
      queueSave(q);
      renderPalette();
    });
    document.getElementById('btnPrev').onclick = () => { persistCurrent(); currentIdx -= 1; renderQuestion(); renderPalette(); };
    document.getElementById('btnNext').onclick = () => {
      persistCurrent();
      if (currentIdx < examState.questions.length - 1) currentIdx += 1;
      renderQuestion(); renderPalette();
    };
    document.getElementById('btnClear').onclick = () => {
      q.answer.selected = null; q.answer.text = '';
      queueSave(q); renderQuestion(); renderPalette();
    };
    document.getElementById('btnMark').onclick = () => {
      q.answer.markedReview = !q.answer.markedReview;
      queueSave(q); renderQuestion(); renderPalette();
    };
    document.getElementById('btnReport').onclick = () => {
      const reason = prompt('Report reason (e.g. ambiguous, wrong options):');
      if (!reason) return;
      api('/attempts/' + examState.attemptId + '/report-question', {
        method: 'POST',
        body: { attempt_question_id: q.id, reason, comments: '' },
      }).then(() => toast('Report submitted')).catch((e) => toast(e.message));
    };
  }

  function persistCurrent() {
    const q = examState.questions[currentIdx];
    if (q) queueSave(q);
  }

  function queueSave(q) {
    saveQueue = saveQueue.then(async () => {
      try {
        const res = await api('/attempts/' + examState.attemptId + '/answer', {
          method: 'POST',
          body: {
            attempt_question_id: q.id,
            selected: q.answer.selected,
            text: q.answer.text,
            marked_review: q.answer.markedReview,
            visited: true,
            session_id: examState.sessionId,
          },
        });
        if (res.feedback) {
          const box = document.getElementById('practiceFeedback');
          if (box) {
            box.innerHTML = `<div class="panel" style="margin-top:12px;border-color:${res.feedback.isCorrect ? 'var(--ok)' : 'var(--alert)'}">
              <strong>${res.feedback.isCorrect ? 'Correct' : 'Incorrect'}</strong>
              <p style="margin-top:6px;color:var(--ink-soft)">${escapeHtml(res.feedback.explanation || '')}</p>
              <p style="font-size:13px">Correct: ${escapeHtml(JSON.stringify(res.feedback.correct))}</p>
            </div>`;
          }
        }
        toast('Saved');
      } catch (err) {
        if (String(err.message).includes('Time expired') || String(err.message).includes('submitted')) {
          go('/mock-test/result/' + examState.attemptId);
        } else toast('Save failed: ' + err.message);
      }
    });
  }

  function bindExamChrome() {
    document.getElementById('btnCalc').onclick = () => document.getElementById('calcPanel').classList.toggle('open');
    document.getElementById('calcClose').onclick = () => document.getElementById('calcPanel').classList.remove('open');
    document.getElementById('btnInstr').onclick = () => {
      modal('Instructions', 'Navigate with Previous/Next or the palette. Mark questions for review. Submit when finished. Timer is server-enforced.');
    };
    document.getElementById('btnSubmit').onclick = confirmSubmit;
    document.getElementById('btnFont').onclick = () => {
      fontScale = fontScale >= 1.25 ? 1 : fontScale + 0.125;
      renderQuestion();
    };
    document.getElementById('btnContrast').onclick = () => document.body.classList.toggle('hc');
    setupCalculator(examState.exam.calculatorType === 'scientific');
    makeDraggable(document.getElementById('calcPanel'), document.getElementById('calcDrag'));
  }

  function confirmSubmit() {
    const qs = examState.questions;
    const attempted = qs.filter((q) => q.answer.selected != null || (q.answer.text && String(q.answer.text).trim())).length;
    const marked = qs.filter((q) => q.answer.markedReview).length;
    modal(
      'Submit test?',
      `Attempted ${attempted} of ${qs.length}. Unanswered ${qs.length - attempted}. Marked for review ${marked}. This cannot be undone.`,
      [
        { label: 'Cancel' },
        {
          label: 'Submit',
          danger: true,
          onClick: () => doSubmit('candidate_submitted'),
        },
      ]
    );
  }

  async function doSubmit(reason) {
    persistCurrent();
    await saveQueue;
    try {
      await api('/attempts/' + examState.attemptId + '/submit', {
        method: 'POST',
        body: { reason, idempotency_key: 'sub-' + examState.attemptId + '-' + Date.now() },
      });
      teardownExam();
      go('/mock-test/result/' + examState.attemptId);
    } catch (err) {
      modal('Submit failed', err.message);
    }
  }

  function startHeartbeat() {
    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(async () => {
      if (!examState) return;
      try {
        const hb = await api('/attempts/' + examState.attemptId + '/heartbeat', { method: 'POST', body: {} });
        if (hb.status === 'submitted') {
          teardownExam();
          go('/mock-test/result/' + examState.attemptId);
          return;
        }
        updateTimerDisplay(hb.remainingSec);
        document.getElementById('warnCount').textContent = 'Warnings: ' + (hb.warningCount || 0);
        document.getElementById('connStatus').textContent = 'Online';
        document.getElementById('examBanner').classList.remove('show', 'offline');
      } catch (e) {
        document.getElementById('connStatus').textContent = 'Reconnecting…';
        const b = document.getElementById('examBanner');
        b.textContent = 'Connection issue — answers will sync when back online.';
        b.classList.add('show', 'offline');
      }
    }, 5000);
  }

  function updateTimerDisplay(sec) {
    const el = document.getElementById('examTimer');
    if (sec == null) { el.textContent = 'Untimed'; el.className = 'timer'; return; }
    el.textContent = fmtTime(sec);
    el.className = 'timer' + (sec <= 60 ? ' crit' : sec <= 300 ? ' warn' : '');
    if (sec === 900 || sec === 300 || sec === 60) {
      toast(sec <= 60 ? '1 minute remaining' : (sec / 60) + ' minutes remaining');
    }
    if (sec <= 0) doSubmit('time_expired');
  }

  function bindIntegrity(data) {
    if (data.mode === 'practice' || integrityBound) return;
    integrityBound = true;
    const onVis = () => {
      if (document.hidden) reportIntegrity('tab_hidden');
    };
    const onBlur = () => reportIntegrity('window_blur');
    const onFs = () => {
      if (!document.fullscreenElement && data.exam.fullscreenRequired) reportIntegrity('exit_fullscreen');
    };
    const block = (type) => (e) => {
      e.preventDefault();
      reportIntegrity(type);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('copy', block('copy'));
    document.addEventListener('paste', block('paste'));
    document.addEventListener('cut', block('cut'));
    document.addEventListener('contextmenu', block('contextmenu'));
    window.addEventListener('beforeunload', examState._beforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    });
    document.addEventListener('keydown', examState._keyHandler = (e) => {
      if ((e.ctrlKey || e.metaKey) && ['p', 'P', 'u', 'U', 's', 'S'].includes(e.key)) {
        e.preventDefault();
        reportIntegrity(e.key.toLowerCase() === 'p' ? 'print' : 'devtools');
      }
      if (e.key === 'F12') {
        e.preventDefault();
        reportIntegrity('devtools');
      }
    });
    examState._cleanupIntegrity = () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFs);
      integrityBound = false;
    };
  }

  async function reportIntegrity(event_type, metadata) {
    if (!examState || examState.mode === 'practice') return;
    try {
      const res = await api('/attempts/' + examState.attemptId + '/integrity-event', {
        method: 'POST',
        body: {
          event_type,
          question_number: examState.questions[currentIdx]?.order,
          metadata: metadata || {},
        },
      });
      document.getElementById('warnCount').textContent = 'Warnings: ' + (res.warningCount || 0);
      if (res.autoSubmitted) {
        teardownExam();
        modal('Test submitted', res.message || 'Integrity limit reached.', [
          { label: 'View result', primary: true, onClick: () => go('/mock-test/result/' + examState.attemptId) },
        ]);
        return;
      }
      if (res.warningNumber) {
        modal(
          'Integrity warning ' + res.warningNumber + ' of ' + res.maxWarnings,
          'A restricted action was detected (' + event_type + '). Further violations may auto-submit your test. OS-level screenshots cannot be fully blocked by a website.'
        );
      }
    } catch (e) { /* ignore */ }
  }

  function teardownExam() {
    clearInterval(heartbeatTimer);
    if (examState?._cleanupIntegrity) examState._cleanupIntegrity();
    if (examState?._beforeUnload) window.removeEventListener('beforeunload', examState._beforeUnload);
    if (examState?._keyHandler) document.removeEventListener('keydown', examState._keyHandler);
    document.getElementById('examShell').classList.remove('active');
    document.getElementById('siteChrome').style.display = '';
    document.getElementById('calcPanel').classList.remove('open');
    if (document.fullscreenElement) document.exitFullscreen?.();
  }

  async function renderResult(id) {
    teardownExam();
    if (!(await ensureAuth())) return;
    const data = await api('/attempts/' + id + '/result');
    const a = data.attempt;
    const an = data.analysis;
    app.innerHTML = `
      <div class="eyebrow">Results</div>
      <h1>${escapeHtml(data.exam.name)}</h1>
      <p class="lead">Attempt #${a.id} · ${a.passed ? 'PASS' : 'FAIL'} · ${a.percentage}% · Score ${a.score}/${a.max_score}</p>
      <div class="result-grid">
        <div class="stat"><div class="n">${a.correct_count}</div><div class="l">Correct</div></div>
        <div class="stat"><div class="n">${a.incorrect_count}</div><div class="l">Incorrect</div></div>
        <div class="stat"><div class="n">${a.unattempted_count}</div><div class="l">Unattempted</div></div>
        <div class="stat"><div class="n">${a.warning_count}</div><div class="l">Integrity warnings</div></div>
        <div class="stat"><div class="n">${a.review_count}</div><div class="l">Marked review</div></div>
        <div class="stat"><div class="n">${escapeHtml(a.submission_reason || a.submission_type || '')}</div><div class="l">Submission</div></div>
      </div>
      <div class="panel">
        <h3>Correct vs incorrect vs unattempted</h3>
        <div class="bar-chart">
          <div class="bar" style="height:${pct(a.correct_count, a.total_questions)}%;background:var(--ok)"><span>Correct</span></div>
          <div class="bar" style="height:${pct(a.incorrect_count, a.total_questions)}%;background:var(--alert)"><span>Incorrect</span></div>
          <div class="bar" style="height:${pct(a.unattempted_count, a.total_questions)}%;background:var(--status-not)"><span>Skipped</span></div>
        </div>
      </div>
      <div class="panel"><h3>Subject performance</h3>${renderStatTable(an.subjectStats)}</div>
      <div class="panel"><h3>Difficulty performance</h3>${renderStatTable(an.diffStats)}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <a class="btn btn-primary" href="/mock-test/review/${a.id}">Answer booklet</a>
        <a class="btn btn-ghost" href="/mock-test">Back to Mock Test</a>
        <a class="btn btn-ghost" href="/mock-test/history">History</a>
      </div>
    `;
  }

  function pct(n, d) { return d ? Math.max(8, Math.round((n / d) * 100)) : 8; }
  function renderStatTable(map) {
    const keys = Object.keys(map || {});
    if (!keys.length) return '<p style="color:var(--ink-faint)">No data</p>';
    return `<table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr style="text-align:left;color:var(--ink-faint)"><th>Name</th><th>Correct</th><th>Incorrect</th><th>Skipped</th></tr>
      ${keys.map((k) => `<tr><td style="padding:6px 0">${escapeHtml(k)}</td><td>${map[k].correct}</td><td>${map[k].incorrect}</td><td>${map[k].unattempted}</td></tr>`).join('')}
    </table>`;
  }

  async function renderReview(id) {
    if (!(await ensureAuth())) return;
    const data = await api('/attempts/' + id + '/review');
    app.innerHTML = `
      <a href="/mock-test/result/${id}" style="color:var(--sand-deep)">← Result</a>
      <h1 style="margin-top:10px">Answer booklet</h1>
      <div class="field" style="max-width:240px;margin:12px 0"><label>Filter</label>
        <select id="revFilter"><option value="all">All</option><option value="correct">Correct</option><option value="incorrect">Incorrect</option><option value="unanswered">Unattempted</option><option value="marked">Marked for review</option></select>
      </div>
      <div id="revList"></div>`;
    const list = document.getElementById('revList');
    const draw = () => {
      const f = document.getElementById('revFilter').value;
      list.innerHTML = data.booklet.filter((q) => {
        if (f === 'correct') return q.isCorrect === true;
        if (f === 'incorrect') return q.isCorrect === false;
        if (f === 'unanswered') return q.unanswered;
        if (f === 'marked') return q.markedReview;
        return true;
      }).map((q) => {
        const cls = q.unanswered ? 'unanswered' : (q.isCorrect ? 'correct' : 'incorrect');
        return `<article class="review-item ${cls}">
          <div class="q-num">Q${q.order} · ${q.subject || ''} · ${q.difficulty || ''} · ${q.markedReview ? 'Marked' : ''}</div>
          <div class="q-text">${escapeHtml(q.text)}</div>
          <ul style="margin:8px 0 8px 18px">${(q.options || []).map((o) => `<li><strong>${o.label}</strong> ${escapeHtml(o.text)}</li>`).join('')}</ul>
          <p>Your answer: <strong>${escapeHtml(JSON.stringify(q.selected ?? q.textAnswer ?? '—'))}</strong></p>
          <p>Correct: <strong>${escapeHtml(JSON.stringify(q.correct))}</strong> · Marks: ${q.marksAwarded}</p>
          <p style="color:var(--ink-soft)">${escapeHtml(q.explanation || '')}</p>
        </article>`;
      }).join('') || '<p>No items.</p>';
    };
    document.getElementById('revFilter').onchange = draw;
    draw();
  }

  async function renderHistory() {
    if (!(await ensureAuth())) return;
    const dash = await api('/dashboard');
    app.innerHTML = `
      <h1>Attempt history</h1>
      <div class="panel" style="overflow:auto">
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr style="text-align:left;color:var(--ink-faint)"><th>ID</th><th>Exam</th><th>Status</th><th>%</th><th>Mode</th><th></th></tr>
          ${(dash.attempts || []).map((a) => `<tr>
            <td style="padding:8px 0">#${a.id}</td>
            <td>${escapeHtml(a.exam_name)}</td>
            <td>${a.status}</td>
            <td>${a.percentage ?? '—'}</td>
            <td>${a.mode}</td>
            <td>${a.status === 'submitted'
              ? `<a href="/mock-test/result/${a.id}">Result</a>`
              : a.status === 'in_progress'
                ? `<a href="/mock-test/attempt/${a.id}">Resume</a>`
                : `<a href="/mock-test/instructions/${a.id}">Continue</a>`}</td>
          </tr>`).join('') || '<tr><td colspan="6">No attempts yet.</td></tr>'}
        </table>
      </div>`;
  }

  async function renderAdmin() {
    if (!(await ensureAuth())) return;
    let stats;
    try { stats = await api('/admin/stats'); }
    catch (e) {
      app.innerHTML = `<div class="panel"><h2>Admin</h2><p>Access denied. Set MOCK_TEST_ADMIN_EMAILS in .env to your login email.</p></div>`;
      return;
    }
    document.getElementById('adminNav').classList.remove('hidden');
    const exams = await api('/exams');
    app.innerHTML = `
      <h1>Mock Test admin</h1>
      <div class="stats-row">
        <div class="stat"><div class="n">${stats.questions}</div><div class="l">Questions</div></div>
        <div class="stat"><div class="n">${stats.drafts}</div><div class="l">AI drafts</div></div>
        <div class="stat"><div class="n">${stats.attempts}</div><div class="l">Attempts</div></div>
        <div class="stat"><div class="n">${stats.integrityEvents}</div><div class="l">Integrity events</div></div>
      </div>
      <div class="panel">
        <h3>Generate questions (Gemini)</h3>
        <div class="grid-filters">
          <div class="field"><label>Exam</label><select id="gExam">${exams.exams.map(e => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Country</label><input id="gCountry" value="Qatar"></div>
          <div class="field"><label>Profession</label><input id="gProf" value="Nurse"></div>
          <div class="field"><label>Topic</label><input id="gTopic" value="Infection Control"></div>
          <div class="field"><label>Difficulty</label><select id="gDiff"><option>easy</option><option selected>medium</option><option>hard</option></select></div>
          <div class="field"><label>Count</label><input id="gCount" type="number" value="5" min="1" max="20"></div>
        </div>
        <button class="btn btn-primary" id="btnGen">Generate drafts</button>
        <p style="margin-top:10px;font-size:13px;color:var(--ink-faint)">Drafts are never auto-published. Approve them below.</p>
      </div>
      <div class="panel">
        <h3>Import previous-year CSV (JSON rows)</h3>
        <p style="font-size:13px;color:var(--ink-soft);margin-bottom:8px">Paste JSON array. Sample template: <a href="/mock-test/templates/sample-import.json" download>sample-import.json</a></p>
        <textarea id="importJson" rows="6" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px" placeholder='[{"exam":"qatar-nursing-prometric-mock","question_text":"...","option_a":"...","correct_answer":"A"}]'></textarea>
        <button class="btn btn-ghost" id="btnImport" style="margin-top:10px">Import</button>
      </div>
      <div class="panel">
        <h3>Review queue</h3>
        <button class="btn btn-ghost" id="btnLoadDrafts">Load drafts</button>
        <div id="draftList" style="margin-top:12px"></div>
      </div>`;
    document.getElementById('btnGen').onclick = async () => {
      try {
        const res = await api('/admin/questions/generate', {
          method: 'POST',
          body: {
            exam_id: Number(document.getElementById('gExam').value),
            country: document.getElementById('gCountry').value,
            profession: document.getElementById('gProf').value,
            topic: document.getElementById('gTopic').value,
            difficulty: document.getElementById('gDiff').value,
            count: Number(document.getElementById('gCount').value),
          },
        });
        toast(`Generated ${res.count} drafts (${res.source})`);
        document.getElementById('btnLoadDrafts').click();
      } catch (e) { modal('Generate failed', e.message); }
    };
    document.getElementById('btnImport').onclick = async () => {
      try {
        const rows = JSON.parse(document.getElementById('importJson').value);
        const res = await api('/admin/questions/import', { method: 'POST', body: { rows, filename: 'paste.json' } });
        toast(`Imported ${res.imported}; errors ${res.errors.length}`);
      } catch (e) { modal('Import failed', e.message); }
    };
    document.getElementById('btnLoadDrafts').onclick = async () => {
      const res = await api('/admin/questions?status=draft');
      document.getElementById('draftList').innerHTML = res.questions.map((q) => `
        <div class="review-item">
          <div class="q-text">${escapeHtml(q.question_text)}</div>
          <div style="margin-top:8px;display:flex;gap:8px">
            <button class="btn btn-primary" data-a="approve" data-id="${q.id}">Approve</button>
            <button class="btn btn-danger" data-a="reject" data-id="${q.id}">Reject</button>
          </div>
        </div>`).join('') || '<p>No drafts.</p>';
      document.getElementById('draftList').querySelectorAll('button').forEach((b) => {
        b.onclick = async () => {
          await api('/admin/questions/' + b.dataset.id + '/review', { method: 'POST', body: { action: b.dataset.a } });
          toast(b.dataset.a + 'd');
          document.getElementById('btnLoadDrafts').click();
        };
      });
    };
  }

  /* ----- calculator without eval ----- */
  function setupCalculator(scientific) {
    const keys = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '=', '+', 'C', '⌫', '+/-', '%'];
    if (scientific) keys.push('√', 'x²', '(', ')');
    const box = document.getElementById('calcKeys');
    box.innerHTML = keys.map((k) => `<button type="button" data-k="${k}">${k}</button>`).join('');
    let expr = '';
    const disp = document.getElementById('calcDisp');
    box.onclick = (e) => {
      const k = e.target.dataset.k;
      if (!k) return;
      if (k === 'C') { expr = ''; disp.value = '0'; return; }
      if (k === '⌫') { expr = expr.slice(0, -1); disp.value = expr || '0'; return; }
      if (k === '+/-') {
        if (expr.startsWith('-')) expr = expr.slice(1);
        else expr = '-' + expr;
        disp.value = expr;
        return;
      }
      if (k === '=') {
        try { disp.value = String(safeCalc(expr)); expr = disp.value; }
        catch { disp.value = 'Error'; expr = ''; }
        return;
      }
      if (k === '√') {
        try { disp.value = String(Math.sqrt(safeCalc(expr || disp.value))); expr = disp.value; }
        catch { disp.value = 'Error'; }
        return;
      }
      if (k === 'x²') {
        try { const v = safeCalc(expr || disp.value); disp.value = String(v * v); expr = disp.value; }
        catch { disp.value = 'Error'; }
        return;
      }
      if (k === '%') {
        try { disp.value = String(safeCalc(expr || disp.value) / 100); expr = disp.value; }
        catch { disp.value = 'Error'; }
        return;
      }
      expr += k;
      disp.value = expr;
    };
  }

  function safeCalc(input) {
    const s = String(input).replace(/\s+/g, '');
    if (!/^[\d.+\-*/()]+$/.test(s)) throw new Error('bad');
    // shunting-yard
    const output = [];
    const ops = [];
    const prec = { '+': 1, '-': 1, '*': 2, '/': 2 };
    let i = 0;
    while (i < s.length) {
      if (/\d|\./.test(s[i])) {
        let j = i + 1;
        while (j < s.length && /[\d.]/.test(s[j])) j++;
        output.push(parseFloat(s.slice(i, j)));
        i = j;
        continue;
      }
      const c = s[i];
      if (c === '(') ops.push(c);
      else if (c === ')') {
        while (ops.length && ops[ops.length - 1] !== '(') output.push(ops.pop());
        ops.pop();
      } else if ('+-*/'.includes(c)) {
        while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[c]) {
          output.push(ops.pop());
        }
        ops.push(c);
      } else throw new Error('bad');
      i++;
    }
    while (ops.length) output.push(ops.pop());
    const st = [];
    for (const t of output) {
      if (typeof t === 'number') st.push(t);
      else {
        const b = st.pop(); const a = st.pop();
        if (t === '+') st.push(a + b);
        else if (t === '-') st.push(a - b);
        else if (t === '*') st.push(a * b);
        else if (t === '/') st.push(a / b);
      }
    }
    if (st.length !== 1 || !Number.isFinite(st[0])) throw new Error('bad');
    return Math.round(st[0] * 1e10) / 1e10;
  }

  function makeDraggable(panel, handle) {
    let ox = 0, oy = 0, drag = false;
    handle.addEventListener('mousedown', (e) => {
      drag = true; ox = e.clientX - panel.offsetLeft; oy = e.clientY - panel.offsetTop;
    });
    window.addEventListener('mouseup', () => { drag = false; });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.top = (e.clientY - oy) + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    });
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  document.getElementById('authBtn').onclick = () => {
    if (!token) redirectLogin();
    else location.href = '/';
  };

  window.addEventListener('popstate', route);
  window.addEventListener('online', () => {
    document.getElementById('netBanner').classList.remove('show');
  });
  window.addEventListener('offline', () => {
    const b = document.getElementById('netBanner');
    b.textContent = 'You are offline. Exam answers queue until reconnect.';
    b.classList.add('show');
  });

  // boot
  if (!token) redirectLogin();
  else {
    // reveal admin nav if permitted (best-effort)
    api('/admin/stats').then(() => {
      document.getElementById('adminNav').classList.remove('hidden');
    }).catch(() => {});
    route();
  }
})();
