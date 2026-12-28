// Connects the web app to Android features that WebView lacks.
(function () {
  'use strict';
  const A = window.Android;
  if (!A) return;
  const KEY = 'jarvis_task_hub_state_v2';
  const define = (obj, name, value) => Object.defineProperty(obj, name, { value, configurable: true });

  // Keep the home screen widget in step with saved tasks
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    setItem.call(this, k, v);
    if (k === KEY) A.syncState(String(v));
  };
  const saved = localStorage.getItem(KEY);
  if (saved) A.syncState(saved);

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
    speak: (u) => { utter = u; A.speak(String(u.text)); },
    cancel: () => A.stopSpeaking(),
    getVoices: () => []
  });
  window.__tts = (type) => { if (utter && utter['on' + type]) utter['on' + type](); };

  // Export through the Android share sheet (blob downloads do not work in WebView)
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#exportBtn')) return;
    e.stopPropagation();
    A.share(localStorage.getItem(KEY) || '{"tasks":[],"activity":[]}');
  }, true);

  const style = document.createElement('style');
  style.textContent = '#installHeaderBtn,#openInstallGuideBtn{display:none!important}';
  document.head.appendChild(style);
})();
