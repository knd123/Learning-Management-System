import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultHomeworkDue, HOMEWORK_DUE_HOURS } from '../shared/classes.ts';

const at = (iso: string) => new Date(iso).getTime();

describe('the due date a class report sets for homework', () => {
  it('is 24 hours after the report is sent, rounded up to the hour', () => {
    assert.equal(HOMEWORK_DUE_HOURS, 24);
    assert.equal(defaultHomeworkDue(at('2026-12-01T21:40:00Z')).toISOString(), '2026-12-02T22:00:00.000Z');
    assert.equal(defaultHomeworkDue(at('2026-12-01T21:00:00Z')).toISOString(), '2026-12-02T21:00:00.000Z');
  });

  it('does not depend on when the class was: a report sent days later still gives a full day', () => {
    const sent = at('2026-12-05T10:15:00Z');
    const due = defaultHomeworkDue(sent);
    assert.ok(due.getTime() - sent >= HOMEWORK_DUE_HOURS * 3_600_000);
    assert.ok(due.getTime() - sent < (HOMEWORK_DUE_HOURS + 1) * 3_600_000);
  });
});
