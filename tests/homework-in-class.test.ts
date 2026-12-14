import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { ClassReportDetail, HomeworkReview, HomeworkView, MentorOverview, MentorSessionDetail, ReportDetail } from '../shared/api.ts';
import type { Course, PublicUser, ReportMetrics } from '../shared/types.ts';
import { reportNarrative, topicLines } from '../server/services/reportText.ts';
import { Client, heldReport, seedAdmin, startHarness, type Harness } from './helpers.ts';

const NY = 'America/New_York';

describe('homework can be handed in online or brought done to class', () => {
  let h: Harness;
  let admin: Client;
  let sara: Client;
  let other: Client;
  let student: Client;
  let nahom: PublicUser;
  let math: Course;
  const session = (day: string) => `${math.id}_202610${day}T2000Z`;
  const detail = (day: string) => sara.get<MentorSessionDetail>(`/api/mentor/sessions/${session(day)}`);
  const report = (day: string, last?: { homeworkId: string; done: Record<string, boolean> }, extra: Parameters<typeof heldReport>[0] = {}, expect = 200) => {
    const form = heldReport({ date: `2026-10-${day}`, attendance: { [nahom.id]: 'present' }, homework: { topic: `Homework of Oct ${day}`, dueAt: `2026-10-${String(Number(day) + 1).padStart(2, '0')}T22:00:00.000Z` }, ...extra });
    if (last) form.set('lastHomework', JSON.stringify(last));
    return sara.form(`/api/mentor/sessions/${session(day)}/report`, form, expect);
  };
  const mine = async () => Object.fromEntries((await student.get<HomeworkView[]>('/api/student/homework')).map((x) => [x.title, x]));
  const at = (iso: string) => (h.clock.now = new Date(iso));

  before(async () => {
    h = await startHarness('2026-10-05T12:00:00Z');
    admin = new Client(h);
    const creds = await seedAdmin(h);
    await admin.login(creds.username, creds.password);
    await admin.put('/api/admin/settings', { timezone: NY, reportDelivery: 'review' });
    const mentor = async (username: string) => (await admin.post<{ user: PublicUser }>('/api/admin/users', { role: 'mentor', username, password: 'mentor-pass-1', displayName: username, email: `${username}@example.org`, subjects: ['Math'], timezone: NY }, 201)).user;
    const saraUser = await mentor('sara');
    await mentor('dawit');
    const created = await admin.post<{ user: PublicUser; password: string }>('/api/admin/users', { role: 'student', username: 'nahom', displayName: 'Nahom Tadesse', grade: 9, parentEmails: 'tigist@example.com', timezone: NY, createMatchRequest: false }, 201);
    nahom = created.user;
    math = await admin.post<Course>('/api/admin/courses', { title: 'Math with Nahom', subject: 'Math', gradeLevel: 9, mentorId: saraUser.id, studentIds: [nahom.id], schedule: [{ weekday: 1, startTime: '16:00', durationMinutes: 60 }], timezone: NY, meetingUrl: '', startDate: '2026-10-01' }, 201);
    sara = new Client(h);
    await sara.login('sara', 'mentor-pass-1');
    other = new Client(h);
    await other.login('dawit', 'mentor-pass-1');
    student = new Client(h);
    await student.login('nahom', created.password);
    at('2026-10-05T21:30:00Z');
    assert.equal((await detail('05')).lastHomework, undefined, 'nothing to ask after the first class');
    await report('05');
  });
  after(() => h.close());

  it('keeps homework open until the next class, then asks the mentor about it', async () => {
    at('2026-10-10T12:00:00Z');
    assert.equal((await mine())['Homework of Oct 05'].status, 'todo', 'the online due date passed, but it can still be brought to class');
    at('2026-10-12T21:30:00Z');
    const { lastHomework } = await detail('12');
    assert.deepEqual([lastHomework?.title, lastHomework?.alreadyDone], ['Homework of Oct 05', []]);
    await report('12', { homeworkId: lastHomework!.id, done: { [nahom.id]: true } });
    const hw = (await mine())['Homework of Oct 05'];
    assert.equal(hw.status, 'submitted');
    assert.ok(hw.submission?.inClass);
    const email = h.mailer.sent.filter((e) => e.to.includes('tigist@example.com')).at(-1)!;
    assert.match(email.text, /Last homework: Homework of Oct 05: done, shown in class/);
    assert.equal((await sara.get<MentorOverview>('/api/mentor/overview')).toReview.length, 0, 'the mentor already saw it');
    const seen = await admin.get<ClassReportDetail>(`/api/admin/class-reports/${session('12')}`);
    assert.deepEqual(seen.lastHomework?.students, [{ studentName: 'Nahom Tadesse', status: 'in_class' }]);
  });

  it("lets the mentor correct the answer, and an edit that doesn't ask keeps it", async () => {
    const { id } = (await detail('12')).lastHomework!;
    const existing = (await detail('12')).homework!.id;
    const edit = (last?: { homeworkId: string; done: Record<string, boolean> }) => report('12', last, { homework: { mode: 'existing', homeworkId: existing } });
    await edit({ homeworkId: id, done: { [nahom.id]: false } });
    assert.equal((await mine())['Homework of Oct 05'].submission, undefined);
    await edit({ homeworkId: id, done: { [nahom.id]: true } });
    const saved = await edit();
    assert.deepEqual(saved.report.lastHomework.status, { [nahom.id]: 'in_class' });
    assert.ok((await mine())['Homework of Oct 05'].submission?.inClass);
    await report('12', { homeworkId: existing, done: {} }, { homework: { mode: 'existing', homeworkId: existing } }, 400);
  });

  it('never overwrites work handed in online', async () => {
    at('2026-10-13T12:00:00Z');
    const hw = (await mine())['Homework of Oct 12'];
    const form = new FormData();
    form.set('text', 'My answers');
    await student.form(`/api/student/homework/${hw.id}/submit`, form);
    at('2026-10-19T21:30:00Z');
    assert.deepEqual((await detail('19')).lastHomework?.alreadyDone, [nahom.id]);
    const saved = await report('19', { homeworkId: hw.id, done: { [nahom.id]: false } });
    assert.equal(saved.report.lastHomework.status[nahom.id], 'online');
    assert.equal((await mine())['Homework of Oct 12'].submission?.text, 'My answers');
  });

  it('lets only the class mentor mark it from the homework page, and take it back', async () => {
    const hw = (await mine())['Homework of Oct 19'];
    const mark = (who: Client, body: object, expect?: number) => who.post(`/api/mentor/homework/${hw.id}/in-class`, body, expect);
    await mark(student, { studentId: nahom.id }, 403);
    assert.ok(await mark(other, { studentId: nahom.id }, 403).then(() => true, () => mark(other, { studentId: nahom.id }, 404)));
    await mark(sara, { studentId: 'someone-else' }, 404);
    await mark(sara, { studentId: nahom.id });
    assert.equal((await sara.get<HomeworkReview>(`/api/mentor/homework/${hw.id}`)).missing.length, 0);
    await mark(sara, { studentId: nahom.id, done: false });
    assert.equal((await mine())['Homework of Oct 19'].submission, undefined);
  });

  it('needs a title that names the topic, for the monthly report', async () => {
    at('2026-10-26T21:30:00Z');
    for (const title of ['', 'Math', 'review', '12', 'x'.repeat(81)]) {
      const form = heldReport({ date: '2026-10-26', title });
      const res = await sara.form(`/api/mentor/sessions/${session('26')}/report`, form, 400);
      assert.match(res.error, /topic/i, title);
    }
    assert.equal((await detail('26')).session.report, undefined);
  });

  it('counts in the monthly report, on time, and leaves out homework still open', async () => {
    at('2026-10-26T21:30:00Z');
    await report('26', { homeworkId: (await detail('26')).lastHomework!.id, done: { [nahom.id]: false } }, { title: 'Adding unlike  fractions', topics: 'We did five problems together' });
    at('2026-11-01T12:00:00Z');
    await admin.post('/api/admin/reports/generate', { month: '2026-10' });
    const { report: r, email } = await admin.get<ReportDetail>(`/api/admin/reports/${nahom.id}__2026-10`);
    assert.deepEqual([r.metrics.homeworkAssigned, r.metrics.homeworkSubmitted, r.metrics.homeworkOnTime], [3, 2, 2], 'Oct 26 homework can still be brought to class');
    assert.match(email.html, /What was taught/);
    assert.deepEqual(r.metrics.courses[0].topicsCovered, ['Fractions', 'Fractions', 'Fractions', 'Adding unlike fractions'], 'titles, oldest first');
    assert.match(email.html, /Adding unlike fractions/);
    assert.doesNotMatch(email.html, /We did five problems/);
  });
});

describe('monthly report wording', () => {
  const metrics = (over: Partial<ReportMetrics>): ReportMetrics => ({
    month: '2026-11', classesScheduled: 7, classesAttended: 7, attendanceRate: 1, homeworkAssigned: 9, homeworkSubmitted: 8, homeworkOnTime: 8, averageHomeworkScore: 90, quizTrend: [],
    courses: [{ courseId: 'c', courseTitle: 'Grade 5 Math', subject: 'Math', mentorName: 'Sara', quizScore: null, topicBreakdown: {}, topicsCovered: ['We cover the following topics:\n- Prime vs composite numbers\n- prime vs composite numbers', 'Place value'] }],
    ...over,
  });

  it('names late homework and low grades even when most homework is done', () => {
    const n = reportNarrative(metrics({ homeworkOnTime: 2, averageHomeworkScore: 60 }), 'Amani', 'November 2026');
    assert.match(n.focusAreas.join('\n'), /Only 2 of the 8 finished assignments were on time/);
    assert.match(n.focusAreas.join('\n'), /averaged 60%/);
    assert.doesNotMatch(n.focusAreas.join('\n'), /No concerns/);
  });

  it('gives tips that fit the student, using a topic from class', () => {
    const good = reportNarrative(metrics({}), 'Martha', 'November 2026');
    const behind = reportNarrative(metrics({ homeworkSubmitted: 0, homeworkOnTime: 0, averageHomeworkScore: null, classesAttended: 3 }), 'Samuel', 'November 2026');
    assert.match(good.focusAreas[0], /No concerns/);
    assert.match(good.recommendations.join(), /Ask Martha to teach you something from Math\. A recent topic was “Place value”/);
    assert.match(behind.recommendations.join('\n'), /family calendar[\s\S]*bring the pages to the next class/);
    assert.notDeepEqual(good.recommendations, behind.recommendations);
  });

  it('turns mentors’ notes into a clean topic list', () => {
    assert.deepEqual(topicLines(metrics({}).courses[0].topicsCovered), ['Prime vs composite numbers', 'Place value']);
  });
});
