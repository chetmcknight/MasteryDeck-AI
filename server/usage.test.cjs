const test = require('node:test');
const assert = require('node:assert/strict');
const { UsageTracker, pacificDay, nextReset } = require('./usage.cjs');

class Store {
  value = null; version = 0;
  async read() { return { value: structuredClone(this.value), version: this.version }; }
  async write(value, version) {
    if (this.version !== version) throw Object.assign(new Error('Conflict'), { code: 412 });
    this.value = structuredClone(value); this.version++;
  }
}

test('concurrent server instances share requests and do not exceed allowance', async () => {
  const store = new Store();
  const options = { limits: { dailyRequests: 500, minuteRequests: 3, minuteInputTokens: 250000 } };
  const a = new UsageTracker(store, options), b = new UsageTracker(store, options);
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).reserve()));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 3);
  assert.equal(results.filter(r => r.status === 'rejected' && r.reason.status === 429).length, 7);
  assert.equal((await new UsageTracker(store).read()).dailyRequests, 3);
});

test('input tokens use reported prompt tokens and expire after rolling 60 seconds', async () => {
  let now = Date.parse('2026-12-05T23:00:00Z');
  const tracker = new UsageTracker(new Store(), { now: () => now });
  const id = await tracker.reserve();
  assert.equal((await tracker.read()).pendingRequests, 1);
  await tracker.finish(id, 1234);
  assert.equal((await tracker.read()).minuteInputTokens, 1234);
  assert.equal((await tracker.read()).pendingRequests, 0);
  now += 60000;
  assert.equal((await tracker.read()).minuteInputTokens, 0);
  assert.equal((await tracker.read()).minuteRequests, 0);
  assert.equal((await tracker.read()).dailyRequests, 1);
});

test('daily count resets at Pacific midnight without resetting rolling minutes', async () => {
  let now = Date.parse('2026-12-06T07:59:40Z');
  const tracker = new UsageTracker(new Store(), { now: () => now });
  await tracker.reserve();
  now += 30000;
  const usage = await tracker.read();
  assert.equal(usage.dailyRequests, 0);
  assert.equal(usage.minuteRequests, 1);
  await tracker.reserve();
  assert.equal((await tracker.read()).dailyRequests, 1);
});

test('Pacific reset handles both daylight saving transitions', () => {
  const spring = Date.parse('2026-03-08T08:00:00Z');
  const fall = Date.parse('2026-11-01T07:00:00Z');
  assert.equal(Date.parse(nextReset(spring)) - spring, 23 * 3600000);
  assert.equal(Date.parse(nextReset(fall)) - fall, 25 * 3600000);
  assert.equal(pacificDay(Date.parse('2026-12-06T07:59:59Z')), '2026-12-05');
});

test('failed requests consume attempts and missing token counts are explicit', async () => {
  const tracker = new UsageTracker(new Store());
  await tracker.finish(await tracker.reserve());
  const usage = await tracker.read();
  assert.equal(usage.dailyRequests, 1);
  assert.equal(usage.unreportedTokens, 1);
  assert.equal(usage.minuteInputTokens, 0);
});

test('daily allowance and token allowance reject before an upstream request', async () => {
  const limits = { dailyRequests: 1, minuteRequests: 15, minuteInputTokens: 100 };
  const tracker = new UsageTracker(new Store(), { limits });
  await tracker.finish(await tracker.reserve(), 50);
  await assert.rejects(tracker.reserve(), e => e.status === 429 && /Daily/.test(e.message));
  const tokenTracker = new UsageTracker(new Store(), { limits: { ...limits, dailyRequests: 500 } });
  await tokenTracker.finish(await tokenTracker.reserve(), 100);
  await assert.rejects(tokenTracker.reserve(), e => e.status === 429 && /token/.test(e.message));
});

test('tracking start remains stable before any generation', async () => {
  let now = Date.now();
  const store = new Store(), tracker = new UsageTracker(store, { now: () => now });
  const first = await tracker.read(); now += 15000;
  assert.equal((await tracker.read()).trackedSince, first.trackedSince);
});
