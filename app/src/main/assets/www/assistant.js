// Calls, meetings and delegated tasks
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// Reads a day and time out of speech; returns what is left as the title
function parseWhen(text, now = new Date()) {
  let rest = ' ' + text.replace(/\b([ap])\.\s?m\.?/gi, '$1m') + ' ';
  const date = new Date(now);
  let hasDay = false, hasTime = false, hour = 0, minute = 0;
  const take = (re) => { const m = rest.match(re); if (m) rest = rest.replace(m[0], ' '); return m; };
  let m;
  if (take(/\bday after tomorrow\b/i)) { date.setDate(date.getDate() + 2); hasDay = true; }
  else if (take(/\btomorrow\b/i)) { date.setDate(date.getDate() + 1); hasDay = true; }
  else if (take(/\btoday\b|\btonight\b/i)) hasDay = true;
  else if ((m = take(new RegExp(`\\b(?:on\\s+)?(?:next\\s+)?(${DAYS.join('|')})\\b`, 'i')))) {
    date.setDate(date.getDate() + ((DAYS.indexOf(m[1].toLowerCase()) - date.getDay() + 7) % 7 || 7)); hasDay = true;
  } else if ((m = take(new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.join('|')})\\b`, 'i')))) {
    date.setMonth(MONTHS.indexOf(m[2].toLowerCase()), +m[1]); hasDay = true;
    if (date < now) date.setFullYear(date.getFullYear() + 1);
  }
  m = take(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i) || take(/\bat\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*o'?clock)?\b/i);
  if (m && +m[1] < 24) {
    hour = +m[1]; minute = +(m[2] || 0); hasTime = true;
    const half = (m[3] || '').toLowerCase();
    if (half) hour = hour % 12 + (half === 'pm' ? 12 : 0);
    else if (hour >= 1 && hour <= 7) hour += 12; // "at 4" means the afternoon
    date.setHours(hour, minute, 0, 0);
    if (!hasDay && date < now) date.setDate(date.getDate() + 1);
  }
  const title = rest.replace(/\s+/g, ' ').trim().replace(/^(?:for|about|to)\s+/i, '').replace(/\s+(?:on|at|for)$/i, '');
  return { date, hasDay, hasTime, title };
}

const whenText = (d) => new Date(d).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const upcoming = (state) => state.meetings.filter((x) => x.at > Date.now() - 3600000).sort((a, b) => a.at - b.at);

function meetingPlugin(jarvis) {
  const book = (title, date, { state, emit }) => {
    state.meetings.push({ id: Date.now(), title, at: date.getTime() });
    emit('changed');
    Native.meeting(title, String(date.getTime()));
    return `${title}, ${whenText(date)}. Your calendar is open. Please tap save there.`;
  };
  const plan = (words, ctx) => {
    const w = parseWhen(words);
    const title = w.title ? `Meeting ${/^with\b/i.test(words.trim()) ? 'with ' : ': '}${w.title.replace(/^with\s+/i, '')}`.replace(' : ', ': ') : 'Meeting';
    if (w.hasTime) return book(title, w.date, ctx);
    ctx.core.pending = (answer, c) => {
      const t = parseWhen(/\d/.test(answer) && !/\b(at|am|pm|a\.m|p\.m)/i.test(answer) ? 'at ' + answer : answer);
      if (!t.hasTime) return null;
      const date = new Date(w.hasDay ? w.date : t.date);
      date.setHours(t.date.getHours(), t.date.getMinutes(), 0, 0);
      return book(title, date, c);
    };
    return `At what time${w.hasDay ? '' : ', and which day'}, ${ctx.state.settings.userName}?`;
  };
  jarvis.register({
    name: 'meeting:list',
    pattern: /^(?:(?:show|list|read|what are)\s+)?(?:my\s+)?(?:meetings|schedule)\??$/i,
    handler: (m, { state }) => upcoming(state).length ? upcoming(state).map((x) => `${x.title}, ${whenText(x.at)}`).join('\n') : 'You have no meetings booked.'
  }).register({
    name: 'meeting:add',
    pattern: /^(?:(?:schedule|set ?up|book|arrange|assign|add|create|fix)\s+)?(?:(?:a|an|the)\s+)?meeting\b\s*(.*)/i,
    handler: (m, ctx) => plan(m[1], ctx)
  });
}

function phonePlugin(jarvis) {
  const confirm = (person, ctx) => {
    ctx.core.pending = (answer) => {
      if (/^(?:yes|yeah|yep|sure|ok|okay|call|do it|go ahead|please)\b/i.test(answer)) { Native.call(person.number); return `Calling ${person.name}.`; }
      return /^(?:no|nope|don'?t)\b/i.test(answer) ? 'Very well, I will not call.' : null;
    };
    return `Shall I call ${person.name} on ${person.number}?`;
  };
  jarvis.register({
    name: 'call',
    pattern: /^(?:please\s+)?(?:make a call to|call|phone|ring|dial)\s+(.+?)(?:\s+please)?\.?$/i,
    handler: (m, ctx) => {
      const who = m[1].trim();
      if (/^\+?[\d\s-]{5,}$/.test(who)) return confirm({ name: 'that number', number: who.replace(/[\s-]/g, '') }, ctx);
      const found = Native.contacts(who);
      if (found === 'permission') { window.retry = ctx.input; return 'Please allow access to your contacts and phone.'; }
      const list = JSON.parse(found);
      if (!list.length) return `I could not find ${who} in your contacts.`;
      if (list.length === 1) return confirm(list[0], ctx);
      ctx.core.pending = (answer, c) => {
        const words = { one: 1, first: 1, two: 2, to: 2, second: 2, three: 3, third: 3 };
        const n = parseInt(answer, 10) || words[answer.toLowerCase().replace(/^(?:number |the )/, '').split(' ')[0]];
        const pick = list[n - 1] || list.find((p) => p.name.toLowerCase() === answer.toLowerCase());
        return pick ? confirm(pick, c) : null;
      };
      return `Which one?\n${list.map((p, i) => `${i + 1}. ${p.name}, ${p.number}`).join('\n')}`;
    }
  }).register({
    name: 'task:assign',
    pattern: /^assign\s+(?:a\s+)?(?:task\s+)?to\s+(\w+)\s*(?:to\s+|:\s*|that\s+|,\s*)(.+)/i,
    handler: (m, { state, emit }) => {
      const who = m[1][0].toUpperCase() + m[1].slice(1);
      state.tasks.push({ id: Date.now(), text: `${who}: ${m[2]}`, priority: 'normal', done: false });
      emit('changed');
      Native.share(`Hi ${who}, a task for you: ${m[2]}`);
      return `Assigned to ${who}. Choose how to send it.`;
    }
  });
}
