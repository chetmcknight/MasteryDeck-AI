const { randomUUID } = require('node:crypto');

const LIMITS = { dailyRequests: 500, minuteRequests: 15, minuteInputTokens: 250000 };
const pacificDay = ms => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date(ms));

function nextReset(ms) {
  const day = pacificDay(ms);
  let lo = ms, hi = ms + 27 * 3600000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (pacificDay(mid) === day) lo = mid; else hi = mid;
  }
  return new Date(hi).toISOString();
}

class UsageTracker {
  constructor(store, { now = Date.now, limits = LIMITS } = {}) {
    this.store = store; this.now = now; this.limits = limits;
  }
  normalize(state, now) {
    state ||= { trackedSince: new Date(now).toISOString(), day: pacificDay(now), requests: 0, events: [] };
    if (state.day !== pacificDay(now)) { state.day = pacificDay(now); state.requests = 0; }
    state.events = state.events.filter(e => e.at > now - 60000);
    return state;
  }
  snapshot(state, now) {
    state = this.normalize(state, now);
    return {
      trackedSince: state.trackedSince, serverTime: new Date(now).toISOString(),
      resetsAt: nextReset(now), limits: this.limits,
      dailyRequests: state.requests, minuteRequests: state.events.length,
      minuteInputTokens: state.events.reduce((n, e) => n + (e.tokens || 0), 0),
      pendingRequests: state.events.filter(e => e.pending).length,
      unreportedTokens: state.events.filter(e => e.unreported).length
    };
  }
  async read() {
    const { value } = await this.store.read();
    if (!value) return this.change((state, now) => this.snapshot(state, now));
    return this.snapshot(value, this.now());
  }
  async change(fn) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const { value, version } = await this.store.read();
      const now = this.now();
      const state = this.normalize(value, now);
      const result = fn(state, now);
      try { await this.store.write(state, version); return result; }
      catch (error) {
        if (![409, 412].includes(Number(error.code)) || attempt === 19) throw error;
        await new Promise(resolve => setTimeout(resolve, 10 + Math.random() * 60));
      }
    }
  }
  async reserve() {
    return this.change((state, now) => {
      const usage = this.snapshot(state, now);
      let reason;
      if (usage.dailyRequests >= this.limits.dailyRequests) reason = 'Daily request allowance reached. Try again after midnight Pacific.';
      else if (usage.minuteRequests >= this.limits.minuteRequests) reason = 'Requests are arriving too quickly. Wait a minute and try again.';
      else if (usage.minuteInputTokens >= this.limits.minuteInputTokens) reason = 'Input token allowance reached. Wait a minute and try again.';
      if (reason) throw Object.assign(new Error(reason), { status: 429, usage });
      const id = randomUUID();
      state.requests++;
      state.events.push({ id, at: now, tokens: 0, pending: true });
      return id;
    });
  }
  async finish(id, inputTokens) {
    await this.change(state => {
      const event = state.events.find(e => e.id === id);
      if (event) {
        event.pending = false;
        event.tokens = Number.isFinite(inputTokens) ? Math.max(0, inputTokens) : 0;
        event.unreported = !Number.isFinite(inputTokens);
      }
    });
  }
}

class GcsStore {
  constructor(bucket, name) { this.bucket = bucket; this.name = name; }
  async read() {
    for (let attempt = 0; attempt < 5; attempt++) {
      let metadata;
      try { [metadata] = await this.bucket.file(this.name).getMetadata(); }
      catch (error) { if (Number(error.code) === 404) return { value: null, version: 0 }; throw error; }
      try {
        const [bytes] = await this.bucket.file(this.name, { generation: metadata.generation }).download();
        return { value: JSON.parse(bytes.toString()), version: metadata.generation };
      } catch (error) { if (Number(error.code) !== 404 || attempt === 4) throw error; }
    }
  }
  async write(value, version) {
    await this.bucket.file(this.name).save(JSON.stringify(value), {
      resumable: false, contentType: 'application/json',
      preconditionOpts: { ifGenerationMatch: version },
      metadata: { cacheControl: 'private, no-store' }
    });
  }
}

module.exports = { UsageTracker, GcsStore, LIMITS, pacificDay, nextReset };
