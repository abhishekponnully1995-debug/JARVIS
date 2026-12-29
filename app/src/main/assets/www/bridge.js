// Connects the web app to Android features that WebView lacks.
(function () {
  'use strict';
  const A = window.Android;
  if (!A) return;
  const KEY = 'jarvis_tasks';
  const define = (obj, name, value) => Object.defineProperty(obj, name, { value, configurable: true });

  // Keep the home screen widget in step with saved tasks
  const toWidget = (tasks) => A.syncState(JSON.stringify({
    tasks: tasks.map((t) => ({ title: t.text, status: t.done ? 'done' : 'assigned' }))
  }));
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    setItem.call(this, k, v);
    if (k === KEY) toWidget(JSON.parse(v));
  };

  define(navigator, 'clipboard', { writeText: (t) => { A.copy(String(t)); return Promise.resolve(); } });

  let rec = null;
  class Recognition {
    start() { rec = this; A.startListening(this.lang || 'en-US'); }
    stop() { A.stopListening(); }
  }
  window.__speech = (type, text) => {
    if (!rec) return;
    if (type === 'start') rec.onstart && rec.onstart();
    else if (type === 'partial' || type === 'final') {
      const result = [{ transcript: text }];
      result.isFinal = type === 'final';
      rec.onresult && rec.onresult({ resultIndex: 0, results: [result] });
    } else if (type === 'error') rec.onerror && rec.onerror({ error: text });
    else if (type === 'end') { const r = rec; rec = null; r.onend && r.onend(); }
  };
  define(window, 'SpeechRecognition', Recognition);

  let utter = null;
  define(window, 'SpeechSynthesisUtterance', class { constructor(t) { this.text = t; } });
  define(window, 'speechSynthesis', {
    speak: (u) => { utter = u; A.speak(String(u.text), u.lang || 'en-GB', u.rate || 1, u.pitch || 1); },
    cancel: () => A.stopSpeaking(),
    getVoices: () => []
  });
  window.__tts = (type) => { if (utter && utter['on' + type]) utter['on' + type](); };

  // Runs after the page script: hide browser-only buttons and open what the widget asked for
  window.addEventListener('load', () => {
    const style = document.createElement('style');
    style.textContent = '#popupLaunchBtn,#embedModalBtn{display:none!important}';
    document.head.appendChild(style);
    toWidget(state.tasks);
    const q = new URLSearchParams(location.search);
    const show = (id) => document.getElementById(id).scrollIntoView({ block: 'center' });
    if (q.get('listen') === '1') { setMode('widget'); setTimeout(toggleVoiceInput, 400); }
    else if (q.get('tab') === 'assign') { show('taskInput'); document.getElementById('taskInput').focus(); }
    else if (q.get('tab') === 'tasks') show('taskList');
    else if (q.get('checkin') === '1') handleCommand('briefing');
  });
})();
