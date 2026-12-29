const $ = (id) => document.getElementById(id);
const fresh = { tasks: [], notes: [], meetings: [], settings: { userName: 'sir', wake: true, theme: 'cobalt', voice: '', rate: 1, pitch: 0.9, speak: true, apiKey: '' } };
function read() {
  try {
    const s = JSON.parse(Native.load() || '{}');
    return { tasks: s.tasks || [], notes: s.notes || [], meetings: s.meetings || [], settings: { ...fresh.settings, ...s.settings } };
  } catch (e) { return structuredClone(fresh); }
}

const state = read();
const jarvis = new JarvisCore(state);
[meetingPlugin, phonePlugin, taskPlugin, timePlugin, utilityPlugin, knowledgePlugin].forEach((plugin) => plugin(jarvis));

const save = () => Native.save(JSON.stringify(state));
let speaking = false, speechGuard;
function say(text) {
  speaking = true;
  clearTimeout(speechGuard); // never stay deaf if the phone reports no end of speech
  speechGuard = setTimeout(() => window.onSpeaking(false), 4000 + text.length * 90);
  Native.speak(text, state.settings.voice, +state.settings.rate, +state.settings.pitch);
}

function bubble(who, text) {
  const el = document.createElement('div');
  el.className = 'bubble ' + who;
  el.textContent = text;
  $('log').appendChild(el);
  $('log').scrollTop = $('log').scrollHeight;
}

function row(text, done, onToggle, onDelete) {
  const li = document.createElement('li');
  if (done) li.className = 'done';
  if (onToggle) {
    const tick = document.createElement('button');
    tick.className = 'tick';
    tick.textContent = done ? '✓' : '';
    tick.onclick = onToggle;
    li.appendChild(tick);
  }
  const span = document.createElement('span');
  span.textContent = text;
  const x = document.createElement('button');
  x.className = 'x';
  x.textContent = '✕';
  x.onclick = onDelete;
  li.append(span, x);
  return li;
}

function render() {
  document.body.dataset.theme = state.settings.theme;
  const remaining = state.tasks.filter((t) => !t.done).length;
  $('count').textContent = remaining ? `${remaining} open` : 'All clear';
  const sorted = [...state.tasks].sort((a, b) => a.done - b.done);
  $('tasks').replaceChildren(...sorted.map((t) => row(t.text + (t.priority === 'high' ? '  ▲' : ''), t.done,
    () => { t.done = !t.done; commit(); },
    () => { state.tasks.splice(state.tasks.indexOf(t), 1); commit(); })));
  $('meetings').replaceChildren(...upcoming(state).map((m) => row(`${m.title} · ${whenText(m.at)}`, false, null,
    () => { state.meetings.splice(state.meetings.indexOf(m), 1); commit(); })));
  Native.keepAwake(!!state.settings.wake);
  $('notes').replaceChildren(...state.notes.map((n) => row(n.text, false, null,
    () => { state.notes.splice(state.notes.indexOf(n), 1); commit(); })));
}
const commit = () => { save(); render(); };

jarvis.use(async ({ input }) => { bubble('me', input); mode('thinking'); });
jarvis.on('changed', commit).on('reply', ({ reply }) => {
  bubble('jarvis', reply);
  $('caption').textContent = reply.split('\n')[0];
  mode('idle');
  if (state.settings.speak) say(reply); else afterReply();
});

const LABEL = { idle: 'Tap to speak', listening: 'Listening…', thinking: 'Working…', speaking: 'Speaking' };
function mode(m) {
  $('reactor').dataset.mode = m;
  $('status').textContent = m === 'idle' && state.settings.wake ? 'Say “Jarvis”' : LABEL[m];
}

function show(tab) {
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.id === tab));
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
}

let listening = false, passive = false, paused = false, awakeUntil = 0, timer;

function listen(isPassive) {
  clearTimeout(timer);
  passive = isPassive;
  listening = true;
  Native.listen('en-IN');
}
// Keep listening for the wake word while the app is on screen
function standby(delay = 700) {
  clearTimeout(timer);
  if (state.settings.wake) timer = setTimeout(() => { if (!listening && !speaking && !paused) listen(true); }, delay);
}
function afterReply() {
  if (jarvis.pending) timer = setTimeout(() => listen(false), 300); // JARVIS asked something, so hear the answer
  else standby();
}
function talk() {
  const wasActive = listening && !passive;
  Native.stopSpeaking();
  speaking = false;
  if (listening) Native.stopListening();
  listening = false;
  if (wasActive) { mode('idle'); standby(); } else timer = setTimeout(() => listen(false), 250);
}
function heard(text) {
  const wake = text.match(/\b(?:(?:hey|ok|okay|hi)\s+)?(?:jarvis|jervis)\b[,.!]?\s*/i);
  const command = wake ? text.slice(wake.index + wake[0].length).trim() : text.trim();
  if (passive && !wake && Date.now() > awakeUntil && !jarvis.pending) return standby(); // not meant for JARVIS
  awakeUntil = 0;
  if (command) return jarvis.execute(command);
  awakeUntil = Date.now() + 12000;
  $('caption').textContent = `Yes, ${state.settings.userName}?`;
  say(`Yes, ${state.settings.userName}?`);
}
window.onSpeech = (type, text) => {
  if (type === 'start') { listening = true; if (!passive) mode('listening'); }
  else if (type === 'partial') { if (!passive) $('caption').textContent = text; }
  else if (type === 'final') { listening = false; heard(text); }
  else if (type === 'error') {
    listening = false;
    mode('idle');
    if (text === 'not-allowed') { state.settings.wake = false; $('wake').checked = false; commit(); }
    if (!passive || text === 'not-allowed') $('caption').textContent = `I could not hear you (${text}).`;
    standby(text === 'no-speech' ? 500 : 2500);
  }
};
window.onSpeaking = (on) => {
  clearTimeout(on ? undefined : speechGuard);
  if (on) { speaking = true; return mode('speaking'); }
  if (!speaking) return;
  speaking = false;
  mode('idle');
  if (awakeUntil > Date.now()) listen(true); else afterReply();
};
window.onPaused = (p) => {
  paused = p;
  if (p) { clearTimeout(timer); Native.stopListening(); listening = false; mode('idle'); }
  else standby();
};
window.onPermission = () => { const again = window.retry; window.retry = null; if (again) jarvis.execute(again); };
window.onRefresh = () => { Object.assign(state, read()); render(); };
window.onVoices = () => {
  const list = JSON.parse(Native.voices());
  $('voice').replaceChildren(new Option('Auto (British male)', ''), ...list.map((v) => new Option(`${v.lang} · ${v.name}`, v.name)));
  $('voice').value = state.settings.voice;
};

$('reactor').onclick = talk;
document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => show(b.dataset.tab); });
document.querySelectorAll('[data-cmd]').forEach((b) => { b.onclick = () => jarvis.execute(b.dataset.cmd); });
const form = (id, input, fn) => { $(id).onsubmit = (e) => { e.preventDefault(); const v = $(input).value.trim(); $(input).value = ''; if (v) fn(v); }; };
form('ask', 'askInput', (v) => jarvis.execute(v));
form('addTask', 'taskInput', (v) => { state.tasks.push({ id: Date.now(), text: v, priority: 'normal', done: false }); commit(); });
form('addNote', 'noteInput', (v) => { state.notes.unshift({ id: Date.now(), text: v }); commit(); });
$('clearDone').onclick = () => { state.tasks = state.tasks.filter((t) => !t.done); commit(); };

for (const key of ['userName', 'apiKey', 'theme', 'voice', 'rate', 'pitch', 'speak', 'wake']) {
  const el = $(key);
  const prop = el.type === 'checkbox' ? 'checked' : 'value';
  el[prop] = state.settings[key];
  el.onchange = () => { state.settings[key] = el[prop]; commit(); if (key === 'wake') { mode('idle'); standby(); } };
}
$('test').onclick = () => say(`At your service, ${state.settings.userName}. All systems are operating normally.`);
$('moreVoices').onclick = () => Native.getVoices();

render();
mode('idle');
window.onVoices();

const action = new URLSearchParams(location.search).get('action');
if (action === 'listen') setTimeout(talk, 300);
else standby(1200);
if (action === 'briefing') jarvis.execute('briefing');
if (action === 'add') { show('tasksPage'); $('taskInput').focus(); }
