import { GoogleAuth } from 'google-auth-library';
import { CAD_PER_USD } from './aiPrices.ts';

/** What the Google Cloud project (the portal and the website) has used since a moment. */
export interface CloudUsage {
  cpuSeconds: number;
  memoryGibSeconds: number;
  requests: number;
  internetBytes: number;
  dbReads: number;
  dbWrites: number;
}

export interface CloudMeter {
  since(start: Date, now: Date): Promise<CloudUsage>;
}

const GIB = 1024 ** 3;
/** Sending a GiB to the internet, rounded up from Google's price of about CA$0.17. */
const CAD_PER_GIB_SENT = 0.2;
/** Storage, builds and secrets: inside Google's free allowances today, so this is a margin. */
const SMALL_ITEMS_CAD = 0.25;

/** Google's list prices, after the monthly (or daily) free allowances. Traffic counts from the first byte, to stay on the safe side. */
export function hostingCostCad(u: CloudUsage, days: number): number {
  const over = (used: number, free: number) => Math.max(0, used - free);
  const usd =
    over(u.cpuSeconds, 180_000) * 0.000024 +
    over(u.memoryGibSeconds, 360_000) * 0.0000025 +
    (over(u.requests, 2_000_000) / 1e6) * 0.4 +
    (over(u.dbReads, 50_000 * days) / 1e5) * 0.03 +
    (over(u.dbWrites, 20_000 * days) / 1e5) * 0.09;
  return usd * CAD_PER_USD + (u.internetBytes / GIB) * CAD_PER_GIB_SENT + SMALL_ITEMS_CAD;
}

const METRICS: Record<keyof CloudUsage, string> = {
  cpuSeconds: 'metric.type="run.googleapis.com/container/cpu/allocation_time"',
  memoryGibSeconds: 'metric.type="run.googleapis.com/container/memory/allocation_time"',
  requests: 'metric.type="run.googleapis.com/request_count"',
  internetBytes: 'metric.type="run.googleapis.com/container/network/sent_bytes_count" AND metric.labels.kind="internet"',
  dbReads: 'metric.type="firestore.googleapis.com/document/read_ops_count"',
  dbWrites: 'metric.type="firestore.googleapis.com/document/write_ops_count"',
};

/** Reads the project's totals from Cloud Monitoring (needs monitoring.timeSeries.list; free at this volume). */
export class GoogleCloudMeter implements CloudMeter {
  private readonly auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/monitoring.read'] });
  private readonly project: string;

  constructor(project: string) {
    this.project = project;
  }

  async since(start: Date, now: Date): Promise<CloudUsage> {
    const { token } = await (await this.auth.getClient()).getAccessToken();
    const seconds = Math.max(60, Math.floor((now.getTime() - start.getTime()) / 1000));
    const total = async (filter: string): Promise<number> => {
      const query = new URLSearchParams({
        filter,
        'interval.startTime': start.toISOString(),
        'interval.endTime': now.toISOString(),
        'aggregation.alignmentPeriod': `${seconds}s`,
        'aggregation.perSeriesAligner': 'ALIGN_SUM',
        'aggregation.crossSeriesReducer': 'REDUCE_SUM',
      });
      const res = await fetch(`https://monitoring.googleapis.com/v3/projects/${this.project}/timeSeries?${query}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Cloud Monitoring answered ${res.status}`);
      const data = (await res.json()) as { timeSeries?: Array<{ points: Array<{ value: { int64Value?: string; doubleValue?: number } }> }> };
      // The newest point covers the whole period; an older one may cover time before it.
      const value = data.timeSeries?.[0]?.points[0]?.value;
      return Number(value?.int64Value ?? value?.doubleValue ?? 0);
    };
    const entries = await Promise.all(Object.entries(METRICS).map(async ([key, filter]) => [key, await total(filter)] as const));
    return Object.fromEntries(entries) as unknown as CloudUsage;
  }
}
