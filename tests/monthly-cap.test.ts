import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { MonthlyUsage } from '../shared/api.ts';
import type { AppNotification, Settings } from '../shared/types.ts';
import { C } from '../server/db/store.ts';
import { AiUnavailableError } from '../server/services/ai.ts';
import { hostingCostCad, type CloudUsage } from '../server/services/cloudCosts.ts';
import { runScheduledJobs } from '../server/services/jobs.ts';
import { AiAllowance, aiAllowanceLeft, CAD_PER_USD, GIB, recordVideoBytes, videoAllowanceLeft } from '../server/services/usage.ts';
import { Client, seedAdmin, startHarness, type Harness } from './helpers.ts';

const QUIET: CloudUsage = { cpuSeconds: 31_000, memoryGibSeconds: 8_500, requests: 106_000, internetBytes: 6 * GIB, dbReads: 400_000, dbWrites: 6_600 };

describe('hosting costs, from Google’s usage figures', () => {
  it('counts only traffic and small items in a normal month', () => {
    assert.equal(hostingCostCad(QUIET, 24).toFixed(2), '1.45');
  });
  it('counts server time and database use past the free allowances', () => {
    const busy = { ...QUIET, cpuSeconds: 280_000, dbReads: 50_000 * 30 + 1_000_000 };
    assert.ok(Math.abs(hostingCostCad(busy, 30) - (1.45 + (2.4 + 0.3) * CAD_PER_USD)) < 0.001);
  });
});

describe('the monthly limit on everything together', () => {
  let h: Harness;
  let admin: Client;
  let cloud = QUIET;
  let asked: Date[] = [];
  const meter = new AiAllowance();
  const usage = () => admin.get<MonthlyUsage>('/api/admin/usage');
  const notices = async () => (await h.store.find<AppNotification>(C.notifications, {})).filter((n) => n.title.startsWith('Recordings and AI paused'));

  before(async () => {
    h = await startHarness('2026-12-10T15:00:00Z');
    meter.attach(h.deps);
    h.deps.cloud = { since: async (start) => (asked.push(start), cloud) };
    admin = new Client(h);
    const creds = await seedAdmin(h);
    await admin.login(creds.username, creds.password);
    await admin.put('/api/admin/settings', { videoMonthlyGb: 100, aiMonthlyLimitCad: 50 });
  });
  after(() => h.close());

  it('starts at CA$8 and measures from the start of Google’s billing month', async () => {
    assert.equal((await usage()).totalCad, undefined);
    await runScheduledJobs(h.deps);
    const u = await usage();
    assert.deepEqual([u.capCad, u.totalCad, u.capReached], [8, 1.45, false]);
    assert.equal(asked[0].toISOString(), '2026-12-01T08:00:00.000Z');
  });

  it('adds AI and the recordings played since the last measurement, without counting them twice', async () => {
    await recordVideoBytes(h.deps, 5 * GIB);
    await h.store.increment(C.usage, '2026-12', { aiUsd: 1 / CAD_PER_USD });
    assert.equal((await usage()).totalCad, 3.45);
    cloud = { ...QUIET, internetBytes: 11 * GIB };
    await runScheduledJobs(h.deps);
    assert.equal((await usage()).totalCad, 3.45);
  });

  it('pauses recordings and AI CA$1 before the limit, and tells the team once', async () => {
    assert.ok((await videoAllowanceLeft(h.deps)) && (await aiAllowanceLeft(h.deps)));
    cloud = { ...QUIET, internetBytes: 29 * GIB }; // 5.80 + 0.25 + 1.00 of AI
    await runScheduledJobs(h.deps);
    await runScheduledJobs(h.deps);
    assert.equal(await videoAllowanceLeft(h.deps), false);
    assert.equal(await aiAllowanceLeft(h.deps), false);
    assert.equal(await meter.remainingUsd(), 0);
    await assert.rejects(meter.check(), (e) => e instanceof AiUnavailableError && /paused until January 1/.test(e.message));
    assert.equal((await usage()).capReached, true);
    assert.equal((await notices()).length, 1);
  });

  it('turns them back on when the team raises the limit, and on the 1st', async () => {
    assert.match((await admin.put('/api/admin/settings', { monthlyCapCad: 1 }, 400)).error, /at least 2/);
    assert.equal((await admin.put<Settings>('/api/admin/settings', { monthlyCapCad: 12 })).monthlyCapCad, 12);
    assert.ok(await videoAllowanceLeft(h.deps));
    await admin.put('/api/admin/settings', { monthlyCapCad: 8 });
    assert.equal(await videoAllowanceLeft(h.deps), false);
    h.clock.now = new Date('2027-01-01T08:01:00Z');
    assert.ok((await videoAllowanceLeft(h.deps)) && (await aiAllowanceLeft(h.deps)));
  });

  it('keeps the last figure, and the other jobs, when Google can’t be asked', async () => {
    h.deps.cloud = { since: async () => { throw new Error('Cloud Monitoring answered 503'); } };
    const result = await runScheduledJobs(h.deps);
    assert.match(result.notes.join(), /monthly costs/);
    assert.ok(await videoAllowanceLeft(h.deps));
  });
});
