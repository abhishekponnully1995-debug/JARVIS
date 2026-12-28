(function () {
  'use strict';

  const STORAGE_KEY = 'jarvis_task_hub_state_v2';
  const THEME_KEY = 'jarvis_task_hub_theme_v1';
  const TTS_KEY = 'jarvis_task_hub_tts_v1';

  const STATUS_LABEL = { assigned: 'Assigned', progress: 'In Progress', done: 'Done' };
  const MODE_LABEL = { execute: 'Do Now', plan: 'Plan', schedule: 'Schedule', research: 'Research' };

  let state = loadState();
  let activeFilter = 'all';
  let searchQuery = '';
  let assignMode = 'execute';
  let assignPriority = 'Normal';
  let selectedTaskId = null;
  let deferredInstallPrompt = null;
  let recognition = null;
  let isListening = false;
  let isSpeaking = false;
  let ttsEnabled = loadTts();
  let toastTimer = null;
  let timerEndAt = null;
  let timerLabelText = 'Timer';
  let timerInterval = null;
  let feed = [];

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    const now = Date.now();
    return {
      tasks: [
        {
          id: 'sample-1',
          title: 'Summarize recent Google Drive files and pull action items',
          mode: 'execute',
          priority: 'High',
          status: 'assigned',
          schedule: '',
          note: 'Sample task — say "mark task 1 done" or tap to edit.',
          createdAt: now - 3600000,
          updatedAt: now - 3600000
        },
        {
          id: 'sample-2',
          title: 'Set up a daily morning briefing with top priorities',
          mode: 'schedule',
          priority: 'Normal',
          status: 'progress',
          schedule: 'Every weekday at 9:00 AM',
          note: 'Sample scheduled reminder ready for /schedule.',
          createdAt: now - 7200000,
          updatedAt: now - 1800000
        }
      ],
      activity: [{ text: 'JARVIS v2 initialized with 2 sample tasks', time: now }]
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('jarvis_task_hub_state_v1');
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tasks)) return defaultState();
      return {
        tasks: parsed.tasks,
        activity: Array.isArray(parsed.activity) ? parsed.activity : []
      };
    } catch (e) {
      return defaultState();
    }
  }

  function loadTts() {
    try {
      const v = localStorage.getItem(TTS_KEY);
      return v === null ? true : v === '1';
    } catch (e) {
      return true;
    }
  }

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}
  }

  function logActivity(text) {
    state.activity.unshift({ text, time: Date.now() });
    state.activity = state.activity.slice(0, 24);
  }

  function truncate(str, max) {
    return str.length > max ? str.slice(0, max - 1) + '…' : str;
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function relTime(ts) {
    const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }

  function formatTaskPrompt(task) {
    const lines = [];
    if (task.mode === 'schedule') {
      lines.push('/schedule (' + (task.schedule || 'set time') + ')');
    } else if (task.mode === 'plan') {
      lines.push('/plan');
    } else if (task.priority === 'Deep' && task.mode === 'execute') {
      lines.push('/goal');
    } else if (task.mode === 'research') {
      lines.push('[Research]');
    } else {
      lines.push('[Task]');
    }

    if (task.priority === 'High') {
      lines.push('Priority: High — keep updates concise and focus on immediate execution.');
    } else if (task.priority === 'Deep') {
      lines.push('Depth: Thorough — verify details and report back clearly.');
    }

    lines.push(task.title);
    if (task.note) lines.push('Notes: ' + task.note);
    return lines.join('\n');
  }

  function buildStatusCheckInPrompt() {
    const open = state.tasks.filter((t) => t.status !== 'done');
    if (!open.length) {
      return 'Give me a brief status check — all my saved tasks are currently marked Done. Suggest what I should tackle next.';
    }
    const lines = ['Please give me a concise status update on these active tasks and suggest next steps:'];
    open.forEach((t, i) => {
      lines.push(`${i + 1}. [${STATUS_LABEL[t.status]} · ${t.priority}] ${t.title}${t.schedule ? ' [' + t.schedule + ']' : ''}`);
    });
    return lines.join('\n');
  }

  // Soft confirmation chime via Web Audio API
  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.48);
    } catch (e) {}
  }

  // Text-to-Speech
  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const preferred = ['Google UK English Male', 'Daniel', 'Arthur', 'Samantha', 'Google US English', 'Aaron'];
    for (const name of preferred) {
      const found = voices.find((v) => v.name && v.name.includes(name));
      if (found) return found;
    }
    return voices.find((v) => v.lang && v.lang.startsWith('en')) || voices[0] || null;
  }

  function speak(text) {
    if (!ttsEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const voice = pickVoice();
      if (voice) utter.voice = voice;
      utter.rate = 1.03;
      utter.pitch = 0.96;
      utter.onstart = () => {
        isSpeaking = true;
        updateOrbVisuals();
      };
      utter.onend = () => {
        isSpeaking = false;
        updateOrbVisuals();
      };
      utter.onerror = () => {
        isSpeaking = false;
        updateOrbVisuals();
      };
      window.speechSynthesis.speak(utter);
    } catch (e) {
      isSpeaking = false;
      updateOrbVisuals();
    }
  }

  function updateTtsButtons() {
    $('ttsToggleBtn').classList.toggle('is-on', ttsEnabled);
    $('widgetTtsBtn').classList.toggle('is-on', ttsEnabled);
  }

  function toggleTts() {
    ttsEnabled = !ttsEnabled;
    try { localStorage.setItem(TTS_KEY, ttsEnabled ? '1' : '0'); } catch (e) {}
    if (!ttsEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    updateTtsButtons();
    showToast(ttsEnabled ? 'Voice replies on' : 'Voice replies muted');
  }

  // Visual state sync for both main & widget orbs
  function updateOrbVisuals(customLabel) {
    const orbs = [$('mainOrbBtn'), $('widgetOrbBtn')];
    const active = isListening || isSpeaking;
    orbs.forEach((o) => {
      o.classList.toggle('listening', isListening);
      o.classList.toggle('speaking', isSpeaking);
    });
    $('brandDial').classList.toggle('active', active);

    let label = customLabel || 'Tap orb to speak';
    if (isListening) label = 'Listening…';
    else if (isSpeaking) label = 'Speaking…';

    $('orbStateLabel').textContent = label;
    $('widgetStateLabel').textContent = label;
  }

  // Conversation Feed
  function pushFeed(role, text, actions) {
    feed.unshift({ role, text, actions: actions || [], time: Date.now() });
    feed = feed.slice(0, 12);
    renderFeed();
    if (role === 'jarvis') {
      $('widgetReply').textContent = text;
    }
  }

  function renderFeed() {
    const box = $('feedList');
    box.innerHTML = '';
    if (!feed.length) {
      const intro = document.createElement('div');
      intro.className = 'bubble jarvis';
      const meta = document.createElement('div');
      meta.className = 'bubble-meta';
      meta.textContent = 'JARVIS · ready';
      const p = document.createElement('div');
      p.textContent = 'Ready for your command. Tap the orb above to speak, or type a command like "assign task check my Drive, high priority", "status update", or "set timer 5 minutes".';
      intro.appendChild(meta);
      intro.appendChild(p);
      box.appendChild(intro);
      return;
    }

    feed.forEach((entry) => {
      const bubble = document.createElement('div');
      bubble.className = 'bubble ' + entry.role;
      const meta = document.createElement('div');
      meta.className = 'bubble-meta';
      meta.textContent = (entry.role === 'user' ? 'You' : 'JARVIS') + ' · ' + relTime(entry.time);
      const body = document.createElement('div');
      body.textContent = entry.text;
      bubble.appendChild(meta);
      bubble.appendChild(body);

      if (entry.actions && entry.actions.length) {
        const actWrap = document.createElement('div');
        actWrap.className = 'bubble-actions';
        entry.actions.forEach((act) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mini-action';
          btn.textContent = act.label;
          btn.addEventListener('click', act.onClick);
          actWrap.appendChild(btn);
        });
        bubble.appendChild(actWrap);
      }
      box.appendChild(bubble);
    });
  }

  // Countdown Timer
  function startTimer(seconds, label) {
    clearInterval(timerInterval);
    timerEndAt = Date.now() + seconds * 1000;
    timerLabelText = label || 'Countdown timer';
    $('timerLabel').textContent = timerLabelText;
    $('widgetTimerLabel').textContent = timerLabelText;
    $('timerBanner').classList.remove('hidden');
    $('widgetTimerBanner').classList.remove('hidden');
    tickTimer();
    timerInterval = setInterval(tickTimer, 250);
  }

  function cancelTimer(silent) {
    clearInterval(timerInterval);
    timerInterval = null;
    timerEndAt = null;
    $('timerBanner').classList.add('hidden');
    $('widgetTimerBanner').classList.add('hidden');
    if (!silent) showToast('Timer cancelled');
  }

  function tickTimer() {
    if (!timerEndAt) return;
    const leftMs = timerEndAt - Date.now();
    if (leftMs <= 0) {
      const doneLabel = timerLabelText;
      cancelTimer(true);
      playChime();
      const msg = `${doneLabel} is finished.`;
      pushFeed('jarvis', msg);
      speak(msg);
      showToast(msg);
      return;
    }
    const totalSec = Math.ceil(leftMs / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const formatted = h > 0
      ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    $('timerReadout').textContent = formatted;
    $('widgetTimerReadout').textContent = formatted;
  }

  // Smart Local Command Engine
  function parseDurationSeconds(text) {
    let total = 0;
    const hr = text.match(/(\d+)\s*(?:hour|hours|hr|hrs)/i);
    const min = text.match(/(\d+)\s*(?:minute|minutes|min|mins)/i);
    const sec = text.match(/(\d+)\s*(?:second|seconds|sec|secs)/i);
    if (hr) total += parseInt(hr[1], 10) * 3600;
    if (min) total += parseInt(min[1], 10) * 60;
    if (sec) total += parseInt(sec[1], 10);
    return total;
  }

  function formatDurationSpoken(seconds) {
    if (seconds >= 3600) {
      const h = Math.round(seconds / 3600);
      return h + (h === 1 ? ' hour' : ' hours');
    }
    if (seconds >= 60) {
      const m = Math.round(seconds / 60);
      return m + (m === 1 ? ' minute' : ' minutes');
    }
    return seconds + (seconds === 1 ? ' second' : ' seconds');
  }

  function findTaskByQuery(q) {
    const clean = q.trim().toLowerCase();
    const numMatch = clean.match(/(?:task\s*)?#?(\d+)/);
    if (numMatch) {
      const idx = parseInt(numMatch[1], 10) - 1;
      if (state.tasks[idx]) return state.tasks[idx];
    }
    return state.tasks.find((t) => t.title.toLowerCase().includes(clean)) || null;
  }

  function parseNewTask(rawBody) {
    let text = rawBody.trim();
    let priority = 'Normal';
    let mode = 'execute';
    let schedule = '';

    if (/\b(urgent|asap|high priority|critical|important)\b/i.test(text)) {
      priority = 'High';
      text = text.replace(/\b(with\s+)?(high priority|urgent|asap|critical|important)\b[,.\s]*/gi, ' ').trim();
    } else if (/\b(deep dive|thorough|detailed)\b/i.test(text)) {
      priority = 'Deep';
      text = text.replace(/\b(with\s+)?(deep dive|thorough|detailed)\b[,.\s]*/gi, ' ').trim();
    }

    if (/\b(research|compare|look up|find out)\b/i.test(text)) {
      mode = 'research';
    } else if (/\b(plan|roadmap|step[- ]by[- ]step)\b/i.test(text)) {
      mode = 'plan';
    }

    const schedMatch = text.match(/\b(every\s+[a-z]+(?:\s+at\s+\d+(?::\d+)?\s*(?:am|pm)?)?|tomorrow(?:\s+at\s+\d+(?::\d+)?\s*(?:am|pm)?)?|at\s+\d+(?::\d+)?\s*(?:am|pm))\b/i);
    if (schedMatch) {
      mode = 'schedule';
      schedule = schedMatch[1];
    }

    text = text.replace(/^[,:;\s-]+|[,:;\s-]+$/g, '');
    return { title: text || rawBody.trim(), priority, mode, schedule };
  }

  function handleCommand(raw) {
    const input = raw.trim();
    if (!input) return;

    pushFeed('user', input);
    const lower = input.toLowerCase();

    // 1. Timer cancel
    if (/\b(cancel|stop|clear)\s+(the\s+)?timer\b/i.test(lower)) {
      if (timerEndAt) {
        cancelTimer(true);
        const msg = 'Timer cancelled.';
        pushFeed('jarvis', msg);
        speak(msg);
      } else {
        const msg = 'There is no active timer right now.';
        pushFeed('jarvis', msg);
        speak(msg);
      }
      return;
    }

    // 2. Set timer
    if (/\b(set|start|run)\s+(a\s+)?timer\b|\btimer\s+(for\s+)?\d+/i.test(lower)) {
      const secs = parseDurationSeconds(lower);
      if (secs > 0) {
        const spoken = formatDurationSpoken(secs);
        startTimer(secs, `${spoken} timer`);
        const msg = `Timer set for ${spoken}. I will alert you when it ends.`;
        logActivity(`Started ${spoken} timer`);
        persistState();
        renderActivity();
        pushFeed('jarvis', msg, [{ label: 'Cancel timer', onClick: () => cancelTimer(false) }]);
        speak(msg);
        return;
      }
    }

    // 3. Time / Date
    if (/\b(what time|current time|time is it)\b/i.test(lower)) {
      const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const msg = `It is ${t}.`;
      pushFeed('jarvis', msg);
      speak(msg);
      return;
    }
    if (/\b(what(?:'s| is)\s+(?:today'?s\s+)?date|what day is it)\b/i.test(lower)) {
      const d = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      const msg = `Today is ${d}.`;
      pushFeed('jarvis', msg);
      speak(msg);
      return;
    }

    // 4. Widget mode toggle
    if (/\b(widget mode|compact mode|mini mode)\b/i.test(lower)) {
      setWidgetMode(true);
      const msg = 'Switched to compact widget mode.';
      pushFeed('jarvis', msg);
      speak(msg);
      return;
    }
    if (/\b(full app|exit widget|expand app)\b/i.test(lower)) {
      setWidgetMode(false);
      const msg = 'Back in full app mode.';
      pushFeed('jarvis', msg);
      speak(msg);
      return;
    }

    // 5. Help / Greeting
    if (/^(hi|hello|hey|hey jarvis|jarvis|help|what can you do|commands)[\s!?.]*$/i.test(lower)) {
      const msg = 'Online and ready. You can say: "assign task review my Drive, high priority", "status update", "mark task 1 done", "delete task 2", or "set timer 5 minutes".';
      pushFeed('jarvis', msg, [
        { label: 'Status update', onClick: () => handleCommand('status update') },
        { label: 'View tasks', onClick: () => { setWidgetMode(false); switchTab('viewTasks'); } }
      ]);
      speak(msg);
      return;
    }

    // 6. Status update / Briefing / List tasks
    if (/\b(status update|status|morning briefing|briefing|list (?:active )?tasks|show tasks|read tasks|what(?:'s| is) active|my tasks)\b/i.test(lower)) {
      const open = state.tasks.filter((t) => t.status !== 'done');
      const high = open.filter((t) => t.priority === 'High').length;
      const done = state.tasks.length - open.length;
      const checkIn = buildStatusCheckInPrompt();
      let msg;
      if (!open.length) {
        msg = `All clear. You have zero active tasks and ${done} completed.`;
      } else {
        const top = open.slice(0, 3).map((t, i) => `${i + 1}: ${t.title}`).join('. ');
        msg = `You have ${open.length} active ${open.length === 1 ? 'task' : 'tasks'}${high ? `, including ${high} high priority` : ''}, and ${done} done. Top items: ${top}.`;
      }
      pushFeed('jarvis', msg, [
        {
          label: 'Copy for Antigravity',
          onClick: () => copyText(checkIn).then(() => showToast('Status check-in copied'))
        },
        {
          label: 'Open Tasks',
          onClick: () => { setWidgetMode(false); switchTab('viewTasks'); }
        }
      ]);
      speak(msg);
      return;
    }

    // 7. Clear completed
    if (/\b(clear|remove|delete)\s+(completed|done)\s*(tasks)?\b/i.test(lower)) {
      const before = state.tasks.length;
      state.tasks = state.tasks.filter((t) => t.status !== 'done');
      const removed = before - state.tasks.length;
      logActivity(`Cleared ${removed} completed tasks`);
      persistState();
      renderTasks();
      renderActivity();
      const msg = removed ? `Cleared ${removed} completed ${removed === 1 ? 'task' : 'tasks'}.` : 'There are no completed tasks to clear.';
      pushFeed('jarvis', msg);
      speak(msg);
      return;
    }

    // 8. Mark done / complete / start / reopen
    const doneMatch = input.match(/\b(?:mark|set|complete|finish|close)\s+(?:task\s*)?(.+?)(?:\s+as\s+(?:done|complete|completed|finished))?$/i);
    if (doneMatch && /\b(done|complete|completed|finish|finished|close)\b/i.test(lower)) {
      const query = doneMatch[1].replace(/\b(as|done|complete|completed|finished)\b/gi, '').trim();
      const task = findTaskByQuery(query);
      if (task) {
        task.status = 'done';
        task.updatedAt = Date.now();
        logActivity(`Completed "${truncate(task.title, 30)}"`);
        persistState();
        renderTasks();
        renderActivity();
        const msg = `Marked "${task.title}" as done.`;
        pushFeed('jarvis', msg);
        speak(msg);
        return;
      }
    }

    const startMatch = input.match(/\b(?:start|begin|resume|mark)\s+(?:task\s*)?(.+?)(?:\s+(?:as\s+)?in progress)?$/i);
    if (startMatch && /\b(start|begin|resume|in progress)\b/i.test(lower)) {
      const query = startMatch[1].replace(/\b(as|in progress)\b/gi, '').trim();
      const task = findTaskByQuery(query);
      if (task) {
        task.status = 'progress';
        task.updatedAt = Date.now();
        logActivity(`Started "${truncate(task.title, 30)}"`);
        persistState();
        renderTasks();
        renderActivity();
        const msg = `Moved "${task.title}" to in progress.`;
        pushFeed('jarvis', msg);
        speak(msg);
        return;
      }
    }

    // 9. Delete task
    const delMatch = input.match(/\b(?:delete|remove)\s+(?:task\s*)?(.+)$/i);
    if (delMatch) {
      const task = findTaskByQuery(delMatch[1]);
      if (task) {
        state.tasks = state.tasks.filter((t) => t.id !== task.id);
        logActivity(`Deleted "${truncate(task.title, 30)}"`);
        persistState();
        renderTasks();
        renderActivity();
        const msg = `Deleted "${task.title}".`;
        pushFeed('jarvis', msg);
        speak(msg);
        return;
      }
    }

    // 10. Assign / Add / Remind / Schedule task
    const addMatch = input.match(/^(?:please\s+)?(?:assign(?:\s+a)?\s+task|add(?:\s+a)?\s+task|create(?:\s+a)?\s+task|new\s+task|todo|remind\s+me\s+to|schedule)\s*[:,-]?\s+(.+)$/i);
    if (addMatch) {
      const parsed = parseNewTask(addMatch[1]);
      if (/^schedule/i.test(input) && parsed.mode !== 'schedule') {
        parsed.mode = 'schedule';
      }
      const created = saveNewTask(parsed.title, parsed.mode, parsed.priority, parsed.schedule);
      const prompt = formatTaskPrompt(created);
      copyText(prompt);
      const msg = `Task assigned: ${created.title}. Priority ${created.priority}. Prompt copied for Antigravity.`;
      pushFeed('jarvis', msg, [
        { label: 'Copy prompt', onClick: () => copyText(prompt).then(() => showToast('Prompt copied')) },
        { label: 'View queue', onClick: () => { setWidgetMode(false); switchTab('viewTasks'); } }
      ]);
      speak(`Task assigned: ${created.title}. Priority ${created.priority}.`);
      return;
    }

    // 11. Send directly to Antigravity prompt
    const askMatch = input.match(/^(?:send|ask)\s+(?:to\s+)?antigravity\s*[:,-]?\s+(.+)$/i);
    if (askMatch) {
      const text = askMatch[1].trim();
      copyText(text);
      const msg = 'Copied your request to the clipboard — paste it into Antigravity chat to run it.';
      pushFeed('jarvis', msg, [{ label: 'Copy again', onClick: () => copyText(text).then(() => showToast('Copied')) }]);
      speak(msg);
      return;
    }

    // 12. Fallback: offer honest 1-tap actions
    const fallbackPrompt = input;
    const msg = `I saved no changes automatically because I'm running offline. Would you like to add "${truncate(input, 56)}" as a task or copy it for Antigravity?`;
    pushFeed('jarvis', msg, [
      {
        label: 'Add as task',
        onClick: () => {
          const parsed = parseNewTask(input);
          const created = saveNewTask(parsed.title, parsed.mode, parsed.priority, parsed.schedule);
          const prompt = formatTaskPrompt(created);
          copyText(prompt);
          showToast('Task added & prompt copied');
          speak(`Added task ${created.title}.`);
        }
      },
      {
        label: 'Copy for Antigravity',
        onClick: () => copyText(fallbackPrompt).then(() => showToast('Copied — paste in chat'))
      }
    ]);
    speak('Tap add as task, or copy it for Antigravity.');
  }

  function saveNewTask(title, mode, priority, schedule) {
    const now = Date.now();
    const task = {
      id: 't-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      title,
      mode: mode || 'execute',
      priority: priority || 'Normal',
      status: 'assigned',
      schedule: mode === 'schedule' ? (schedule || '') : '',
      note: '',
      createdAt: now,
      updatedAt: now
    };
    state.tasks.unshift(task);
    logActivity(`Assigned "${truncate(task.title, 32)}"`);
    persistState();
    renderTasks();
    renderActivity();
    return task;
  }

  // Voice Recognition (shared for Main Orb & Widget Orb)
  function toggleVoiceCommand() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast('Speech API unavailable — type or use keyboard mic');
      pushFeed('jarvis', 'Voice recognition is not supported in this browser view. Type a command below or use your keyboard microphone.');
      return;
    }

    if (isListening && recognition) {
      recognition.stop();
      return;
    }

    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      recognition = new SR();
      recognition.lang = 'en-US';
      recognition.interimResults = true;
      recognition.continuous = false;

      let finalTranscript = '';

      recognition.onstart = () => {
        isListening = true;
        updateOrbVisuals('Listening…');
      };

      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalTranscript += piece;
          else interim += piece;
        }
        const live = (finalTranscript + interim).trim();
        if (live) {
          $('orbHint').textContent = `"${live}"`;
          $('widgetReply').textContent = `"${live}"`;
        }
      };

      recognition.onerror = (event) => {
        isListening = false;
        updateOrbVisuals();
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          showToast('Mic blocked — allow microphone or type command');
          $('orbHint').textContent = 'Mic blocked — allow permission in browser settings or type below.';
        } else if (event.error !== 'no-speech') {
          showToast('Voice error: ' + event.error);
        }
      };

      recognition.onend = () => {
        isListening = false;
        updateOrbVisuals();
        const cmd = finalTranscript.trim();
        if (cmd) {
          $('orbHint').textContent = 'Try “assign task review Drive notes, high priority” or “status update”';
          handleCommand(cmd);
        }
      };

      recognition.start();
    } catch (e) {
      isListening = false;
      updateOrbVisuals();
      showToast('Unable to start microphone');
    }
  }

  // Widget Mode
  function setWidgetMode(enabled) {
    document.body.classList.toggle('is-widget', Boolean(enabled));
    const url = new URL(location.href);
    if (enabled) url.searchParams.set('mode', 'widget');
    else url.searchParams.delete('mode');
    try { history.replaceState(null, '', url.toString()); } catch (e) {}
  }

  // Theme
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const isLight = theme === 'light';
    $('themeIconSun').classList.toggle('hidden', !isLight);
    $('themeIconMoon').classList.toggle('hidden', isLight);
    $('metaThemeColor').setAttribute('content', isLight ? '#f3f6f9' : '#0c1116');
  }

  function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    if (!saved) {
      saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    applyTheme(saved);
  }

  // Navigation
  function switchTab(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === viewId));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === viewId));
  }

  // Render Tasks & Stats
  function renderTasks() {
    const activeCount = state.tasks.filter((t) => t.status !== 'done').length;
    const doneCount = state.tasks.length - activeCount;
    $('statActive').textContent = String(activeCount);
    $('statDone').textContent = String(doneCount);
    $('widgetStats').textContent = `${activeCount} active · ${doneCount} done`;

    const q = searchQuery.trim().toLowerCase();
    const filtered = state.tasks.filter((t) => {
      if (activeFilter !== 'all' && t.status !== activeFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.note && t.note.toLowerCase().includes(q)) ||
        (MODE_LABEL[t.mode] || '').toLowerCase().includes(q)
      );
    });

    const list = $('taskList');
    list.innerHTML = '';

    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = state.tasks.length ? 'No tasks match your filter.' : 'Your task queue is empty.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary';
      btn.style.maxWidth = '200px';
      btn.textContent = 'Assign a task';
      btn.addEventListener('click', () => switchTab('viewAssign'));
      empty.appendChild(p);
      empty.appendChild(btn);
      list.appendChild(empty);
      return;
    }

    filtered.forEach((task) => {
      const idx = state.tasks.indexOf(task) + 1;
      const item = document.createElement('article');
      item.className = 'task-item' + (task.status === 'done' ? ' is-done' : '');

      const top = document.createElement('div');
      top.className = 'task-top';

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'status-toggle';
      toggle.setAttribute('data-status', task.status);
      toggle.setAttribute('aria-label', 'Cycle status for ' + task.title);
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const order = ['assigned', 'progress', 'done'];
        task.status = order[(order.indexOf(task.status) + 1) % order.length];
        task.updatedAt = Date.now();
        logActivity(`Moved #${idx} "${truncate(task.title, 26)}" → ${STATUS_LABEL[task.status]}`);
        persistState();
        renderTasks();
        renderActivity();
        showToast(`Task #${idx} → ${STATUS_LABEL[task.status]}`);
      });

      const body = document.createElement('button');
      body.type = 'button';
      body.className = 'task-body';
      body.addEventListener('click', () => openTaskSheet(task.id));

      const title = document.createElement('h3');
      title.className = 'task-title';
      title.textContent = task.title;

      const meta = document.createElement('div');
      meta.className = 'task-meta';

      const idxSpan = document.createElement('span');
      idxSpan.className = 'task-idx';
      idxSpan.textContent = '#' + idx;

      const stSpan = document.createElement('span');
      stSpan.className = 'status-label ' + task.status;
      stSpan.textContent = STATUS_LABEL[task.status];

      const modeSpan = document.createElement('span');
      modeSpan.className = 'meta-tag';
      modeSpan.textContent = task.mode === 'schedule' && task.schedule
        ? task.schedule
        : MODE_LABEL[task.mode] || 'Task';

      const priSpan = document.createElement('span');
      priSpan.className = 'priority-dot ' + task.priority.toLowerCase();
      priSpan.textContent = task.priority;

      meta.appendChild(idxSpan);
      meta.appendChild(stSpan);
      meta.appendChild(modeSpan);
      meta.appendChild(priSpan);

      body.appendChild(title);
      body.appendChild(meta);
      top.appendChild(toggle);
      top.appendChild(body);
      item.appendChild(top);

      if (task.note) {
        const notePreview = document.createElement('div');
        notePreview.className = 'task-note-preview';
        notePreview.textContent = task.note;
        item.appendChild(notePreview);
      }

      list.appendChild(item);
    });
  }

  function renderActivity() {
    const box = $('activityList');
    box.innerHTML = '';
    if (!state.activity.length) {
      const p = document.createElement('p');
      p.className = 'panel-copy';
      p.style.marginBottom = '0';
      p.textContent = 'No activity yet.';
      box.appendChild(p);
      return;
    }
    state.activity.forEach((a) => {
      const row = document.createElement('div');
      row.className = 'activity-item';
      const txt = document.createElement('span');
      txt.textContent = a.text;
      const tm = document.createElement('span');
      tm.className = 'activity-time';
      tm.textContent = relTime(a.time);
      row.appendChild(txt);
      row.appendChild(tm);
      box.appendChild(row);
    });
  }

  // Task Sheet
  function openTaskSheet(id) {
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return;
    selectedTaskId = id;
    $('detailTitleInput').value = task.title;
    $('detailStatusSelect').value = task.status;
    $('detailPrioritySelect').value = task.priority;
    $('detailNoteInput').value = task.note || '';
    $('taskSheet').classList.remove('hidden');
  }

  function closeTaskSheet() {
    selectedTaskId = null;
    $('taskSheet').classList.add('hidden');
  }

  // Wire up events
  $('mainOrbBtn').addEventListener('click', toggleVoiceCommand);
  $('widgetOrbBtn').addEventListener('click', toggleVoiceCommand);
  $('ttsToggleBtn').addEventListener('click', toggleTts);
  $('widgetTtsBtn').addEventListener('click', toggleTts);
  $('enterWidgetBtn').addEventListener('click', () => setWidgetMode(true));
  $('exitWidgetBtn').addEventListener('click', () => setWidgetMode(false));
  $('openWidgetFromUpdatesBtn').addEventListener('click', () => setWidgetMode(true));
  $('widgetOpenAssignBtn').addEventListener('click', () => { setWidgetMode(false); switchTab('viewAssign'); });

  $('cancelTimerBtn').addEventListener('click', () => cancelTimer(false));
  $('widgetCancelTimerBtn').addEventListener('click', () => cancelTimer(false));

  $('commandForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('commandInput').value;
    $('commandInput').value = '';
    handleCommand(val);
  });

  $('widgetCommandForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('widgetCommandInput').value;
    $('widgetCommandInput').value = '';
    handleCommand(val);
  });

  document.querySelectorAll('[data-quick-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => handleCommand(btn.dataset.quickCmd));
  });

  $('themeToggleBtn').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  });

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('searchInput').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderTasks();
  });

  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      activeFilter = pill.dataset.filter;
      document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderTasks();
    });
  });

  function setAssignMode(mode) {
    assignMode = mode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    $('scheduleField').classList.toggle('hidden', mode !== 'schedule');
  }

  document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => setAssignMode(b.dataset.mode)));
  document.querySelectorAll('.priority-btn').forEach((b) => {
    b.addEventListener('click', () => {
      assignPriority = b.dataset.priority;
      document.querySelectorAll('.priority-btn').forEach((x) => x.classList.toggle('active', x === b));
    });
  });

  document.querySelectorAll('[data-preset-text]').forEach((chip) => {
    chip.addEventListener('click', () => {
      setAssignMode(chip.dataset.presetMode || 'execute');
      $('taskInput').value = chip.dataset.presetText || '';
      $('taskInput').focus();
    });
  });

  function submitAssignForm(copyAfter) {
    const title = $('taskInput').value.trim();
    if (!title) {
      showToast('Enter a task first');
      $('taskInput').focus();
      return;
    }
    const task = saveNewTask(title, assignMode, assignPriority, $('scheduleInput').value.trim());
    const prompt = formatTaskPrompt(task);
    $('assignPromptCode').textContent = prompt;
    $('assignPromptBox').classList.remove('hidden');
    $('taskInput').value = '';
    if (copyAfter) {
      copyText(prompt).then((ok) => {
        showToast(ok ? 'Saved & copied — paste in chat' : 'Saved — copy prompt below');
        speak('Task saved and command copied.');
      });
    } else {
      showToast('Task saved to queue');
      switchTab('viewTasks');
    }
  }

  $('saveAndCopyBtn').addEventListener('click', () => submitAssignForm(true));
  $('saveOnlyBtn').addEventListener('click', () => submitAssignForm(false));
  $('copyAgainBtn').addEventListener('click', () => copyText($('assignPromptCode').textContent).then(() => showToast('Command copied')));

  // Assign tab quick dictate
  $('voiceDictateBtn').addEventListener('click', () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast('Use your keyboard mic — voice API unavailable');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = true;
      const base = $('taskInput').value.trim() ? $('taskInput').value.trim() + ' ' : '';
      rec.onstart = () => {
        $('voiceDictateBtn').classList.add('listening');
        $('voiceDictateLabel').textContent = 'Listening…';
      };
      rec.onresult = (e) => {
        let tr = '';
        for (let i = 0; i < e.results.length; i++) tr += e.results[i][0].transcript;
        $('taskInput').value = base + tr;
      };
      rec.onend = () => {
        $('voiceDictateBtn').classList.remove('listening');
        $('voiceDictateLabel').textContent = 'Dictate';
      };
      rec.onerror = () => {
        $('voiceDictateBtn').classList.remove('listening');
        $('voiceDictateLabel').textContent = 'Dictate';
        showToast('Mic blocked — use keyboard dictation');
      };
      rec.start();
    } catch (e) {
      showToast('Mic unavailable here');
    }
  });

  // Updates & Check-in
  function runStatusCheckIn(goToUpdates) {
    const prompt = buildStatusCheckInPrompt();
    $('updatePromptCode').textContent = prompt;
    $('updatePromptBox').classList.remove('hidden');
    if (goToUpdates) switchTab('viewUpdates');
    copyText(prompt).then((ok) => showToast(ok ? 'Status check-in copied' : 'Check-in ready below'));
  }

  $('quickStatusCheckBtn').addEventListener('click', () => runStatusCheckIn(true));
  $('generateUpdatePromptBtn').addEventListener('click', () => runStatusCheckIn(false));
  $('copyUpdatePromptAgainBtn').addEventListener('click', () => copyText($('updatePromptCode').textContent).then(() => showToast('Copied')));

  // Backup / Restore
  $('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'jarvis-tasks-backup.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup exported');
  });

  $('importBtn').addEventListener('click', () => $('importFileInput').click());
  $('importFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.tasks)) throw new Error('Invalid');
        state = {
          tasks: parsed.tasks,
          activity: Array.isArray(parsed.activity) ? parsed.activity : []
        };
        logActivity(`Imported ${state.tasks.length} tasks from backup`);
        persistState();
        renderTasks();
        renderActivity();
        showToast('Tasks restored');
      } catch (err) {
        showToast('Invalid backup file');
      }
    };
    reader.readAsText(file);
    $('importFileInput').value = '';
  });

  // Detail Sheet Events
  $('closeTaskSheetBtn').addEventListener('click', closeTaskSheet);
  $('taskSheet').addEventListener('click', (e) => { if (e.target === $('taskSheet')) closeTaskSheet(); });
  $('saveDetailBtn').addEventListener('click', () => {
    const task = state.tasks.find((t) => t.id === selectedTaskId);
    if (!task) return;
    task.title = $('detailTitleInput').value.trim() || task.title;
    task.status = $('detailStatusSelect').value;
    task.priority = $('detailPrioritySelect').value;
    task.note = $('detailNoteInput').value.trim();
    task.updatedAt = Date.now();
    logActivity(`Updated "${truncate(task.title, 30)}"`);
    persistState();
    renderTasks();
    renderActivity();
    closeTaskSheet();
    showToast('Task updated');
  });
  $('copyDetailPromptBtn').addEventListener('click', () => {
    const task = state.tasks.find((t) => t.id === selectedTaskId);
    if (!task) return;
    const prompt = formatTaskPrompt({
      ...task,
      title: $('detailTitleInput').value.trim() || task.title,
      priority: $('detailPrioritySelect').value,
      note: $('detailNoteInput').value.trim()
    });
    copyText(prompt).then(() => showToast('Command copied'));
  });
  $('deleteDetailBtn').addEventListener('click', () => {
    const task = state.tasks.find((t) => t.id === selectedTaskId);
    if (!task) return;
    state.tasks = state.tasks.filter((t) => t.id !== selectedTaskId);
    logActivity(`Deleted "${truncate(task.title, 30)}"`);
    persistState();
    renderTasks();
    renderActivity();
    closeTaskSheet();
    showToast('Task deleted');
  });

  // Install Sheet & PWA prompt
  const openInstallSheet = () => $('installSheet').classList.remove('hidden');
  const closeInstallSheet = () => $('installSheet').classList.add('hidden');
  $('openInstallGuideBtn').addEventListener('click', openInstallSheet);
  $('closeInstallSheetBtn').addEventListener('click', closeInstallSheet);
  $('doneInstallGuideBtn').addEventListener('click', closeInstallSheet);
  $('installSheet').addEventListener('click', (e) => { if (e.target === $('installSheet')) closeInstallSheet(); });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('installHeaderBtn').classList.remove('hidden');
    $('triggerNativeInstallBtn').classList.remove('hidden');
  });

  async function runNativeInstall() {
    if (!deferredInstallPrompt) { openInstallSheet(); return; }
    deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice;
    if (res.outcome === 'accepted') showToast('JARVIS installed');
    deferredInstallPrompt = null;
    $('installHeaderBtn').classList.add('hidden');
    $('triggerNativeInstallBtn').classList.add('hidden');
    closeInstallSheet();
  }

  $('installHeaderBtn').addEventListener('click', runNativeInstall);
  $('triggerNativeInstallBtn').addEventListener('click', runNativeInstall);

  // URL Shortcut handling (?mode=widget, ?tab=assign, ?checkin=1, ?listen=1)
  function applyUrlParams() {
    const params = new URLSearchParams(location.search);
    if (params.get('mode') === 'widget') setWidgetMode(true);
    const tab = params.get('tab');
    if (tab === 'tasks') switchTab('viewTasks');
    else if (tab === 'assign') switchTab('viewAssign');
    else if (tab === 'updates') switchTab('viewUpdates');
    else switchTab('viewJarvis');
    if (params.get('checkin') === '1') runStatusCheckIn(false);
    if (params.get('listen') === '1') setTimeout(toggleVoiceCommand, 400);
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => pickVoice();
  }

  initTheme();
  updateTtsButtons();
  renderFeed();
  renderTasks();
  renderActivity();
  applyUrlParams();
})();
