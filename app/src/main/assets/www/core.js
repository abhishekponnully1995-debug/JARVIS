// Central assistant core: event bus, middleware and pluggable commands
class JarvisCore {
  constructor(state) {
    this.state = state;
    this.commands = [];
    this.middlewares = [];
    this.listeners = new Map();
    this.pending = null; // handler for the answer to a question JARVIS asked
  }
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
    return this;
  }
  emit(event, payload) { (this.listeners.get(event) || []).forEach((fn) => fn(payload)); }
  use(fn) { this.middlewares.push(fn); return this; }
  register(command) { this.commands.push(command); return this; }
  async execute(rawInput) {
    const input = String(rawInput ?? '').trim();
    if (!input) return;
    const ctx = { input, state: this.state, emit: this.emit.bind(this), core: this };
    let name = 'fallback';
    let reply = `I did not catch a command in "${input}". Say "help" to hear what I can do.`;
    try {
      for (const mw of this.middlewares) await mw(ctx);
      let answered = false;
      if (this.pending) {
        const follow = this.pending;
        this.pending = null;
        const answer = /^(?:cancel|never ?mind|stop)\b/i.test(input) ? 'Very well, cancelled.' : await follow(input, ctx);
        if (answer) { name = 'follow-up'; reply = answer; answered = true; }
      }
      for (const cmd of answered ? [] : this.commands) {
        const match = input.match(cmd.pattern);
        if (match) { name = cmd.name; reply = await cmd.handler(match, ctx); break; }
      }
    } catch (err) {
      name = 'error';
      reply = `That command failed: ${err.message}`;
    }
    this.emit('reply', { command: name, reply });
    return reply;
  }
}
