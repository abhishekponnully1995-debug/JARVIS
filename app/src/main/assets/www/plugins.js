const changed = (emit) => emit('changed');
const open = (state) => state.tasks.filter((t) => !t.done);
const numbered = (state) => open(state).map((t, i) => `${i + 1}. ${t.text}${t.priority === 'high' ? ' (high)' : ''}`);

function taskPlugin(jarvis) {
  // Numbers always refer to the open tasks in the order shown on screen and widget
  const nth = (state, n) => open(state)[parseInt(n, 10) - 1];
  jarvis.register({
    name: 'task:add',
    pattern: /^(?:(?:add|create|new|assign)\s+(?:a\s+)?task\s*(?:to\s+|:\s*)?|remind me to\s+|i need to\s+)(.+)/i,
    handler: (m, { state, emit }) => {
      const high = /\b(urgent|asap|high priority)\b/i.test(m[1]);
      const text = m[1].replace(/,?\s*\b(urgent|asap|high priority)\b/gi, '').trim() || m[1];
      const task = { id: Date.now(), text, priority: high ? 'high' : 'normal', done: false };
      high ? state.tasks.unshift(task) : state.tasks.push(task);
      changed(emit);
      return `Task added: ${text}.`;
    }
  }).register({
    name: 'task:done',
    pattern: /^(?:complete|finish|done)\s+(?:task\s*)?#?(\d+)/i,
    handler: (m, { state, emit }) => {
      const t = nth(state, m[1]);
      if (!t) return `There is no open task number ${m[1]}.`;
      t.done = true; changed(emit);
      return `Completed: ${t.text}.`;
    }
  }).register({
    name: 'task:delete',
    pattern: /^(?:delete|remove)\s+(?:task\s*)?#?(\d+)/i,
    handler: (m, { state, emit }) => {
      const t = nth(state, m[1]);
      if (!t) return `There is no open task number ${m[1]}.`;
      state.tasks.splice(state.tasks.indexOf(t), 1); changed(emit);
      return `Removed: ${t.text}.`;
    }
  }).register({
    name: 'task:list',
    pattern: /^(?:(?:show|list|read)\s+(?:my\s+)?tasks|my tasks|tasks|what'?s left)/i,
    handler: (m, { state }) => open(state).length ? numbered(state).join('\n') : 'Your task list is clear.'
  });
}

function timePlugin(jarvis) {
  jarvis.register({
    name: 'timer',
    pattern: /(?:set|start)\s+(?:a\s+)?timer\s+(?:for\s+)?(\d+)\s*(h|hour|m|min|s|sec)/i,
    handler: (m) => {
      const unit = m[2][0].toLowerCase();
      const n = parseInt(m[1], 10);
      Native.timer(n * (unit === 'h' ? 3600 : unit === 'm' ? 60 : 1));
      return `Timer set for ${n} ${unit === 'h' ? 'hours' : unit === 'm' ? 'minutes' : 'seconds'}.`;
    }
  }).register({
    name: 'briefing',
    pattern: /briefing|status (?:report|update)/i,
    handler: (m, { state }) => {
      const h = new Date().getHours();
      const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
      const list = numbered(state);
      const meet = upcoming(state)[0];
      const next = meet ? `Next: ${meet.title}, ${whenText(meet.at)}.\n` : '';
      return `${hello}, ${state.settings.userName}. It is ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ` + next +
        (list.length ? `You have ${list.length} open task${list.length === 1 ? '' : 's'}.\n${list.slice(0, 4).join('\n')}` : 'Your task list is clear.');
    }
  }).register({
    name: 'clock',
    pattern: /what(?:'s| is)?\s+(?:the\s+)?(time|date|day)|what time/i,
    handler: (m) => m[1] && m[1] !== 'time'
      ? `Today is ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`
      : `It is ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
  });
}

function utilityPlugin(jarvis) {
  jarvis.register({
    name: 'note',
    pattern: /^(?:note|add note|remember)(?:\s+that)?[:\s]\s*(.+)/i,
    handler: (m, { state, emit }) => {
      state.notes.unshift({ id: Date.now(), text: m[1] }); changed(emit);
      return `Noted: ${m[1]}.`;
    }
  }).register({
    name: 'percent',
    pattern: /([\d.]+)\s*(?:%|percent)\s+of\s+([\d,.]+)/i,
    handler: (m) => `${m[1]} percent of ${m[2]} is ${+(parseFloat(m[1]) * parseFloat(m[2].replace(/,/g, '')) / 100).toFixed(2)}.`
  }).register({
    name: 'maths',
    pattern: /^(?:what is\s+|calculate\s+)?([\d\s.+\-*/()x×÷]*\d\s*[+\-*/x×÷]\s*[\d(][\d\s.+\-*/()x×÷]*)\??$/i,
    handler: (m) => {
      const expr = m[1].replace(/[x×]/g, '*').replace(/÷/g, '/');
      // The pattern above only lets digits and arithmetic symbols through
      const value = Function(`"use strict";return (${expr})`)();
      return `${m[1].trim()} is ${+value.toFixed(4)}.`;
    }
  }).register({
    name: 'theme',
    pattern: /(?:protocol|theme)\s+(cobalt|amber|crimson|stealth)/i,
    handler: (m, { state, emit }) => {
      state.settings.theme = m[1].toLowerCase(); changed(emit);
      return `${m[1]} protocol engaged.`;
    }
  }).register({
    name: 'help',
    pattern: /^(?:help|commands|what can you do)/i,
    handler: () => 'Try: call Rakesh. Schedule a meeting with Anish tomorrow at 3 pm. Assign task to Silpa to send the quote. Add task call the client. Complete task 1. Briefing. Set timer 10 minutes. 18% of 4500. Note: bring samples. Protocol amber.'
  });
}

// Registered last, so local commands always win
function knowledgePlugin(jarvis) {
  jarvis.register({
    name: 'ask',
    pattern: /.+/,
    handler: async (m, { state }) => {
      const { apiKey, userName } = state.settings;
      if (apiKey) {
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text:
            `You are JARVIS, a calm, dry-witted British assistant. Address the user as "${userName}". Answer in at most 3 short sentences, plain text.\n\n${m[0]}` }] }] })
        });
        if (!res.ok) throw new Error(`Gemini returned ${res.status}. Check the key in Settings.`);
        const data = await res.json();
        return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || 'I received no answer.';
      }
      const q = m[0].match(/^(?:who|what) (?:is|was|are) (.+?)\??$|^(?:tell me about|explain|define) (.+?)\??$/i);
      if (q) {
        const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q[1] || q[2])}`);
        if (res.ok) {
          const data = await res.json();
          if (data.extract) return data.extract.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
        }
      }
      return 'I cannot answer that offline. Add a Gemini key in Settings, or say "help".';
    }
  });
}
