import type { Deps } from '../deps.ts';
import { C } from '../db/store.ts';

/**
 * What students open in the portal, for the monthly reports: class recordings, class slides and
 * homework worksheets. One small document the first time a student opens each one (opening it
 * again costs a failed create, nothing more), so it stays cheap.
 */
export type EngagementKind = 'recording' | 'slides' | 'worksheet';

/** Tracking started on this day; items from before it are left out of the reports, not counted as unopened. */
export const ENGAGEMENT_TRACKED_FROM = '2026-12-15T00:00:00.000Z';

export interface EngagementMark {
  id: string; // `${kind}__${studentId}__${itemId}`
  kind: EngagementKind;
  studentId: string;
  /** Session id for a recording; the file id for slides and worksheets. */
  itemId: string;
  courseId?: string;
  at: string;
}

export const engagementKey = (kind: EngagementKind, itemId: string) => `${kind}__${itemId}`;

/** Notes that a student opened something; never stops the student from getting it. */
export async function markOpened(deps: Deps, kind: EngagementKind, studentId: string, itemId: string, courseId?: string): Promise<void> {
  try {
    await deps.store.createIfAbsent<EngagementMark>(C.engagement, { id: `${kind}__${studentId}__${itemId}`, kind, studentId, itemId, courseId, at: deps.now().toISOString() });
  } catch (err) {
    console.error('[engagement] could not record an open:', err);
  }
}

/** Everything a student has opened, as `${kind}__${itemId}` keys. */
export async function openedBy(deps: Deps, studentId: string): Promise<Set<string>> {
  const marks = await deps.store.find<EngagementMark>(C.engagement, { studentId });
  return new Set(marks.map((m) => engagementKey(m.kind, m.itemId)));
}
