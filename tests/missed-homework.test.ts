import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Course, Homework, PublicUser, Submission } from '../shared/types.ts';
import { C } from '../server/db/store.ts';
import { Client, CountingStore, seedAdmin, startHarness, type Harness } from './helpers.ts';

const NY = 'America/New_York';

describe('parents hear when their child misses three homework assignments in a row', () => {
  let h: Harness;
  let store: CountingStore;
  let abel: PublicUser;
  let bina: PublicUser;
  let abelMath: Course;
  let binaMath: Course;
  let binaScience: Course;

  const tick = async (at: string) => {
    h.clock.now = new Date(at);
    const res = await fetch(`${h.baseUrl}/api/cron/tick`, { method: 'POST', headers: { 'x-cron-secret': 'cron-secret' } });
    return ((await res.json()) as { missedHomeworkEmails: number }).missedHomeworkEmails;
  };
  const homework = (id: string, course: Course, dueAt: string) => {
    const assignedAt = new Date(new Date(dueAt).getTime() - 24 * 3_600_000).toISOString();
    return store.put<Homework>(C.homework, { id: `${course.id}-${id}`, courseId: course.id, mentorId: course.mentorId, title: `Homework ${id}`, instructions: '', attachments: [], dueAt, assignedAt, createdAt: assignedAt, updatedAt: assignedAt });
  };
  /** The same Math homework in Abel's and Bina's classes. */
  const math = async (id: string, dueAt: string) => {
    await homework(id, abelMath, dueAt);
    await homework(id, binaMath, dueAt);
  };
  const handIn = (homeworkId: string, course: Course, student: PublicUser, at: string) =>
    store.put<Submission>(C.submissions, { id: `${course.id}-${homeworkId}__${student.id}`, homeworkId: `${course.id}-${homeworkId}`, courseId: course.id, studentId: student.id, text: '', attachments: [{ kind: 'link', url: 'https://example.com/photo', name: 'photo' }], submittedAt: at, updatedAt: at });
  const missedEmails = () => h.mailer.sent.filter((e) => /homework assignments in a row/.test(e.subject));

  before(async () => {
    store = new CountingStore();
    h = await startHarness('2026-11-02T12:00:00Z', { store });
    const admin = new Client(h);
    const creds = await seedAdmin(h);
    await admin.login(creds.username, creds.password);
    await admin.put('/api/admin/settings', { timezone: NY });
    const sara = (await admin.post<{ user: PublicUser }>('/api/admin/users', { role: 'mentor', username: 'sara', password: 'mentor-pass-1', displayName: 'Sara Bekele', email: 'sara@example.org', subjects: ['Math', 'Science'], timezone: NY }, 201)).user;
    abel = (await admin.post<{ user: PublicUser }>('/api/admin/users', { role: 'student', username: 'abel', displayName: 'Abel Kebede', email: 'abel@example.com', grade: 7, timezone: NY, parentEmails: 'almaz@example.com', createMatchRequest: false }, 201)).user;
    bina = (await admin.post<{ user: PublicUser }>('/api/admin/users', { role: 'student', username: 'bina', displayName: 'Bina Haile', email: 'bina@example.com', grade: 7, timezone: NY, parentEmails: 'hana@example.com', createMatchRequest: false }, 201)).user;
    const course = (subject: string, student: PublicUser) =>
      admin.post<Course>('/api/admin/courses', { title: `Grade 7 ${subject} - ${student.displayName}`, subject, gradeLevel: 7, mentorId: sara.id, studentIds: [student.id], schedule: [{ weekday: 1, startTime: '16:00', durationMinutes: 60 }], timezone: NY, meetingUrl: '', startDate: '2026-11-01' }, 201);
    abelMath = await course('Math', abel);
    binaMath = await course('Math', bina);
    binaScience = await course('Science', bina);
  });
  after(() => h.close());

  it('starts counting from its first run, so homework due before it existed sends nothing', async () => {
    await math('old', '2026-11-01T23:00:00.000Z');
    assert.equal(await tick('2026-11-02T12:00:00Z'), 0);
  });

  it('sends nothing for one or two missed, or when one of the last three was handed in', async () => {
    await math('m1', '2026-11-03T23:00:00.000Z');
    await homework('s1', binaScience, '2026-11-04T23:00:00.000Z');
    await math('m2', '2026-11-05T23:00:00.000Z');
    await math('m3', '2026-11-06T23:00:00.000Z');
    await handIn('s1', binaScience, bina, '2026-11-04T20:00:00.000Z');
    assert.equal(await tick('2026-11-11T12:00:00Z'), 0, 'Abel: 1 missed since counting began');
    assert.equal(await tick('2026-11-13T12:00:00Z'), 0, 'Abel: 2 missed since counting began (the one missed before does not count); Bina handed in Science');
  });

  it("emails the parents (not the student) once the third in a row goes past due, across the child's classes", async () => {
    assert.equal(await tick('2026-11-13T22:30:00Z'), 0, 'm3 can still be brought to class for a week after it was due');
    assert.equal(await tick('2026-11-14T12:00:00Z'), 1, 'Abel missed m1, m2, m3; Bina handed in s1 in between');
    const [email] = missedEmails();
    assert.deepEqual(email.to, ['almaz@example.com']);
    assert.equal(email.subject, 'Abel has missed 3 homework assignments in a row');
    assert.match(email.text, /Abel has not handed in the last 3 homework assignments, online or in class:\n- Math: Homework m1 \(due Tue, Nov 3, 6:00 PM EST\)\n- Math: Homework m2 .*\n- Math: Homework m3 /);
    assert.match(email.text, /within 24 hours of class/);
    assert.match(email.text, /"Attach photos or files"/);
    assert.match(email.text, new RegExp(`https://lms.example.org/parent/students/${abel.id}`));
    assert.match(email.html || '', /See Abel/);
    assert.equal(await tick('2026-11-14T12:30:00Z'), 0, 'not again on the next run');
  });

  it('does not repeat for the fourth or fifth missed, but does after three more in a row', async () => {
    await math('m4', '2026-11-08T23:00:00.000Z');
    await math('m5', '2026-11-09T23:00:00.000Z');
    await math('m6', '2026-11-10T23:00:00.000Z');
    assert.equal(await tick('2026-11-16T12:00:00Z'), 1, 'Bina now missed m2, m3, m4; Abel is on a fourth');
    assert.deepEqual(missedEmails().at(-1)!.to, ['hana@example.com']);
    assert.equal(await tick('2026-11-17T12:00:00Z'), 0);
    assert.equal(await tick('2026-11-18T12:00:00Z'), 1, 'Abel missed m4, m5, m6 since the first email; Bina is on m5, m6 after hers');
    assert.deepEqual(missedEmails().at(-1)!.to, ['almaz@example.com']);
    assert.match(missedEmails().at(-1)!.text, /Homework m4[\s\S]*Homework m5[\s\S]*Homework m6/);
    assert.equal(missedEmails().length, 3);
  });

  it('costs almost nothing on a run when no homework fell due', async () => {
    const cost = await store.measure(() => tick('2026-11-18T12:30:00Z'));
    assert.equal(cost.readsBy[C.homework], 1, 'one empty query: which homework fell due since the last run');
    assert.equal(cost.readsBy[C.submissions] || 0, 0);
  });
});
