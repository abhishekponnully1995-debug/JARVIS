const $ = (id) => document.getElementById(id);
const fresh = { tasks: [], notes: [], settings: { userName: 'Abi', theme: 'cobalt', voice: '', rate: 1, pitch: 0.9, speak: true, apiKey: '' } };
function read() {
  try {
    const s = JSON.parse(Native.load() || '{}');
    return { tasks: s.tasks || [], notes: s.notes || [], settings: { ...fresh.settings, ...s.settings } };
  } catch (e) { return structuredClone(fresh); }
}

const state = read();
const jarvis = new JarvisCore(state);
[taskPlugin, timePlugin, utilityPlugin, knowledgePlugin].forEach((plugin) => plugin(jarvis));

const save = () => Native.save(JSON.stringify(state));
const say = (text) => Native.speak(text, state.settings.voice, +state.settings.rate, +state.settings.pitch);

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
  $('notes').replaceChildren(...state.notes.map((n) => row(n.text, false, null,
    () => { state.notes.splice(state.notes.indexOf(n), 1); commit(); })));
}
const commit = () => { save(); render(); };

jarvis.use(async ({ input }) => { bubble('me', input); mode('thinking'); });
jarvis.on('changed', commit).on('reply', ({ reply }) => {
  bubble('jarvis', reply);
  $('caption').textContent = reply.split('\n')[0];
  mode('idle');
  if (state.settings.speak) say(reply);
});

const LABEL = { idle: 'Tap to speak', listening: 'Listening…', thinking: 'Working…', speaking: 'Speaking' };
function mode(m) { $('reactor').dataset.mode = m; $('status').textContent = LABEL[m]; }

function show(tab) {
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.id === tab));
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
}

let listening = false;
function talk() {
  if (listening) return Native.stopListening();
  Native.stopSpeaking();
  Native.listen('en-IN');
}
window.onSpeech = (type, text) => {
  if (type === 'start') { listening = true; mode('listening'); }
  else if (type === 'partial') $('caption').textContent = text;
  else if (type === 'final') { listening = false; jarvis.execute(text); }
  else if (type === 'error') { listening = false; mode('idle'); $('caption').textContent = `I could not hear you (${text}).`; }
};
window.onSpeaking = (on) => mode(on ? 'speaking' : 'idle');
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

for (const key of ['userName', 'apiKey', 'theme', 'voice', 'rate', 'pitch', 'speak']) {
  const el = $(key);
  const prop = el.type === 'checkbox' ? 'checked' : 'value';
  el[prop] = state.settings[key];
  el.onchange = () => { state.settings[key] = el[prop]; commit(); };
}
$('test').onclick = () => say(`At your service, ${state.settings.userName}. All systems are operating normally.`);
$('moreVoices').onclick = () => Native.getVoices();

render();
mode('idle');
window.onVoices();

const action = new URLSearchParams(location.search).get('action');
if (action === 'listen') setTimeout(talk, 300);
if (action === 'briefing') jarvis.execute('briefing');
if (action === 'add') { show('tasksPage'); $('taskInput').focus(); }
