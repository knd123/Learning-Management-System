import type { MonthlyUsage } from '../../shared/api.ts';
import { addMonths, monthInZone, monthStartUtc } from '../../shared/time.ts';
import { C } from '../db/store.ts';
import type { Deps } from '../deps.ts';
import { AiUnavailableError, type AiMeter, type AiUsage } from './ai.ts';
import { aiCostUsd, CAD_PER_USD } from './aiPrices.ts';
import { hostingCostCad } from './cloudCosts.ts';
import { notifyAdmins } from './notifications.ts';
import { getSettings } from './settings.ts';

/** Google bills by calendar month in Pacific time; the monthly allowances reset at the same moment. */
export const BILLING_TIME_ZONE = 'America/Los_Angeles';

export const GIB = 1024 ** 3;
export { AI_PRICES, aiCostUsd, BATCH_DISCOUNT, CAD_PER_USD } from './aiPrices.ts';

export function usageMonth(now: Date): string {
  return monthInZone(now, BILLING_TIME_ZONE);
}

interface UsageDoc {
  id: string;
  videoBytes?: number;
  aiUsd?: number;
  aiRequests?: number;
  aiInputTokens?: number;
  aiOutputTokens?: number;
  /** Hosting of the portal and website this month, from Google's own usage figures. */
  hostingCad?: number;
  /** videoBytes when hostingCad was worked out: recordings played since then are added on top. */
  hostingVideoBytes?: number;
}

/** Recordings and AI pause this far under the monthly limit, leaving room for the pages themselves until the 1st. */
export const BASICS_RESERVE_CAD = 1;
/** What each GB of recordings played costs (see Settings). */
const CAD_PER_VIDEO_GB = 0.2;

async function thisMonth(deps: Deps): Promise<{ month: string; doc: UsageDoc | null }> {
  const month = usageMonth(deps.now());
  return { month, doc: await deps.store.get<UsageDoc>(C.usage, month) };
}

/** "December 1": the first day of the month after `month` ("2026-11"). */
export function resetsOn(month: string): string {
  const [y, m] = addMonths(month, 1).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1, 12)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

/** Tells the team once a month that an allowance ran out. */
async function announceOnce(deps: Deps, key: 'video' | 'ai' | 'total', month: string, title: string, body: string): Promise<void> {
  if (await deps.store.createIfAbsent(C.locks, { id: `allowance_${key}_${month}`, createdAt: deps.now().toISOString() })) {
    await notifyAdmins(deps, title, body, '/admin/settings');
  }
}

const gb = (bytes: number) => (bytes / GIB).toFixed(1);
const cad = (amount: number) => `CA$${amount.toFixed(2)}`;

/** Hosting plus the portal's AI so far this month, in CA$. */
function totalCad(doc: UsageDoc | null): number {
  const newVideo = Math.max(0, (doc?.videoBytes || 0) - (doc?.hostingVideoBytes || 0)) / GIB;
  return (doc?.hostingCad || 0) + newVideo * CAD_PER_VIDEO_GB + (doc?.aiUsd || 0) * CAD_PER_USD;
}

/** True while the month's total leaves room for the optional extras (recordings and AI). Tells the team, once, when it doesn't. */
async function underMonthlyCap(deps: Deps, capCad: number, month: string, doc: UsageDoc | null): Promise<boolean> {
  const total = totalCad(doc);
  if (total < capCad - BASICS_RESERVE_CAD) return true;
  await announceOnce(
    deps,
    'total',
    month,
    'Recordings and AI paused to keep the monthly cost down',
    `The portal and website have cost about ${cad(total)} this month, close to the ${cad(capCad)} limit set in Settings. Class recordings and the portal's AI features wait until ${resetsOn(month)}; everything else keeps working. Raise the limit in Settings to turn them back on now.`,
  );
  return false;
}

/** Works out this month's hosting cost from Google's usage figures. Runs with the scheduled jobs. */
export async function refreshHostingCost(deps: Deps): Promise<void> {
  if (!deps.cloud) return;
  const now = deps.now();
  const { month, doc } = await thisMonth(deps);
  const start = monthStartUtc(month, BILLING_TIME_ZONE);
  const usage = await deps.cloud.since(start, now);
  const hostingCad = hostingCostCad(usage, (now.getTime() - start.getTime()) / 86_400_000);
  // Written as differences, so recordings and AI counted meanwhile are kept.
  await deps.store.increment(C.usage, month, {
    hostingCad: hostingCad - (doc?.hostingCad || 0),
    hostingVideoBytes: (doc?.videoBytes || 0) - (doc?.hostingVideoBytes || 0),
  });
  const settings = await getSettings(deps.store);
  await underMonthlyCap(deps, settings.monthlyCapCad, month, (await thisMonth(deps)).doc);
}

/** False once students have played this month's recording allowance (and the team is told, once). */
export async function videoAllowanceLeft(deps: Deps): Promise<boolean> {
  const settings = await getSettings(deps.store);
  const { month, doc } = await thisMonth(deps);
  if (!(await underMonthlyCap(deps, settings.monthlyCapCad, month, doc))) return false;
  const used = doc?.videoBytes || 0;
  if (used < settings.videoMonthlyGb * GIB) return true;
  await announceOnce(
    deps,
    'video',
    month,
    'Recording playback paused until next month',
    `Students have played ${gb(used)} GB of class recordings this month, the allowance set in Settings. Recordings play again on ${resetsOn(month)}, or raise the allowance in Settings (each extra GB costs about CA$0.20).`,
  );
  return false;
}

export async function recordVideoBytes(deps: Deps, bytes: number): Promise<void> {
  if (bytes > 0) await deps.store.increment(C.usage, usageMonth(deps.now()), { videoBytes: bytes });
}

/** True while this month's AI spending is under the allowance. Doesn't tell anyone. */
export async function aiAllowanceLeft(deps: Deps): Promise<boolean> {
  const settings = await getSettings(deps.store);
  const { doc } = await thisMonth(deps);
  return (doc?.aiUsd || 0) * CAD_PER_USD < settings.aiMonthlyLimitCad && totalCad(doc) < settings.monthlyCapCad - BASICS_RESERVE_CAD;
}

/** The monthly AI allowance, checked before every Gemini request. Attach it to the deps once they exist. */
export class AiAllowance implements AiMeter {
  private deps?: Deps;

  attach(deps: Deps): this {
    this.deps = deps;
    return this;
  }

  async check(): Promise<void> {
    const deps = this.deps;
    if (!deps || (await aiAllowanceLeft(deps))) return;
    const settings = await getSettings(deps.store);
    const { month, doc } = await thisMonth(deps);
    if (!(await underMonthlyCap(deps, settings.monthlyCapCad, month, doc))) {
      throw new AiUnavailableError(`AI features are paused until ${resetsOn(month)} to keep the monthly cost under the limit in Settings.`);
    }
    await announceOnce(
      deps,
      'ai',
      month,
      'AI features paused until next month',
      `AI use this month has reached the ${cad(settings.aiMonthlyLimitCad)} allowance set in Settings. Until ${resetsOn(month)}, parent reports use the standard template, monthly quizzes wait, and homework drafts are off. Raise the allowance in Settings to turn them back on now.`,
    );
    throw new AiUnavailableError(`This month's AI allowance is used up. AI features come back on ${resetsOn(month)}; the Abugida team can raise the allowance in Settings.`);
  }

  async record(usage: AiUsage): Promise<void> {
    if (!this.deps) return;
    await this.deps.store.increment(C.usage, usageMonth(this.deps.now()), {
      aiUsd: aiCostUsd(usage.model, usage.inputTokens, usage.outputTokens, usage.batch),
      aiRequests: 1,
      aiInputTokens: usage.inputTokens,
      aiOutputTokens: usage.outputTokens,
    });
  }

  async remainingUsd(): Promise<number> {
    if (!this.deps) return Infinity;
    const settings = await getSettings(this.deps.store);
    const { doc } = await thisMonth(this.deps);
    const underCap = (settings.monthlyCapCad - BASICS_RESERVE_CAD - totalCad(doc)) / CAD_PER_USD;
    return Math.max(0, Math.min(underCap, settings.aiMonthlyLimitCad / CAD_PER_USD - (doc?.aiUsd || 0)));
  }

  async hold(usd: number): Promise<void> {
    if (this.deps && usd) await this.deps.store.increment(C.usage, usageMonth(this.deps.now()), { aiUsd: usd });
  }
}

export async function usageSummary(deps: Deps): Promise<MonthlyUsage> {
  const settings = await getSettings(deps.store);
  const { month, doc } = await thisMonth(deps);
  return {
    month,
    resetsOn: resetsOn(month),
    videoGb: Math.round(((doc?.videoBytes || 0) / GIB) * 100) / 100,
    videoLimitGb: settings.videoMonthlyGb,
    aiCad: Math.ceil((doc?.aiUsd || 0) * CAD_PER_USD * 100) / 100,
    aiLimitCad: settings.aiMonthlyLimitCad,
    aiRequests: doc?.aiRequests || 0,
    ...(doc?.hostingCad ? { totalCad: Math.ceil(totalCad(doc) * 100 - 1e-6) / 100 } : {}),
    capCad: settings.monthlyCapCad,
    capReached: totalCad(doc) >= settings.monthlyCapCad - BASICS_RESERVE_CAD,
  };
}
