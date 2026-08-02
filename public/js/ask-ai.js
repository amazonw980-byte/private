(function () {
  if (window.__askAiLoaded) return;
  window.__askAiLoaded = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/js/ask-ai.css';
  document.head.appendChild(link);

  let sessionId = null;
  try { sessionId = Number(sessionStorage.getItem('ic_ask_session')) || null; } catch (e) {}
  let token = null;
  try { token = localStorage.getItem('ic_token'); } catch (e) {}

  const root = document.createElement('div');
  root.id = 'askAiRoot';
  root.innerHTML = `
    <div id="askAiPanel" role="dialog" aria-label="Ask AI counsellor">
      <div id="askAiHead"><strong>Ask AI</strong><button type="button" id="askAiClose" aria-label="Close">×</button></div>
      <div id="askAiMsgs"></div>
      <div id="askAiInput">
        <button type="button" id="askAiMic" title="Voice">🎙</button>
        <textarea id="askAiText" rows="1" placeholder="Ask about courses, countries, eligibility…"></textarea>
        <button type="button" id="askAiSend">Send</button>
      </div>
    </div>
    <button type="button" id="askAiFab" aria-label="Open Ask AI">Ask AI</button>
  `;
  document.body.appendChild(root);

  const panel = document.getElementById('askAiPanel');
  const msgs = document.getElementById('askAiMsgs');
  function add(role, text) {
    const d = document.createElement('div');
    d.className = 'ask-msg ' + (role === 'user' ? 'user' : 'ai');
    d.textContent = text;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
  }
  add('ai', 'Hi — I am your IndusCadre career counsellor. Ask about countries, courses, eligibility, or your Gulf pathway.');

  document.getElementById('askAiFab').onclick = () => panel.classList.toggle('open');
  document.getElementById('askAiClose').onclick = () => panel.classList.remove('open');

  async function send(text) {
    text = String(text || '').trim();
    if (!text) return;
    add('user', text);
    document.getElementById('askAiText').value = '';
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const lang = localStorage.getItem('ic_ui_lang') || 'en';
      const langMap = { en: 'English', hi: 'Hindi', ur: 'Urdu', ar: 'Arabic' };
      const res = await fetch(
        (typeof window.icApiUrl === 'function' ? window.icApiUrl('/api/counsellor/chat') : '/api/counsellor/chat'),
        {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: text, session_id: sessionId, lang: langMap[lang] || 'English' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      sessionId = data.session_id;
      try { sessionStorage.setItem('ic_ask_session', String(sessionId)); } catch (e) {}
      add('ai', data.reply);
    } catch (e) {
      add('ai', 'I could not reach the counsellor service. Please try again in a moment.');
    }
  }

  document.getElementById('askAiSend').onclick = () => send(document.getElementById('askAiText').value);
  document.getElementById('askAiText').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e.target.value); }
  };
  document.getElementById('askAiMic').onclick = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { add('ai', 'Voice input needs Chrome or Edge.'); return; }
    const r = new SR();
    r.lang = 'en-IN';
    r.onresult = (ev) => send(ev.results[0][0].transcript);
    r.start();
  };
})();
