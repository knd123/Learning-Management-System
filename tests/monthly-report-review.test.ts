import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { MentorReportItem, ReportDetail, ReportRow } from '../shared/api.ts';
import type { Course, PublicUser } from '../shared/types.ts';
import { C } from '../server/db/store.ts';
import type { StoredFile } from '../server/services/files.ts';
import { Client, heldReport, seedAdmin, startHarness, type Harness } from './helpers.ts';

const NY = 'America/New_York';
const MONTH = '2026-12';

describe('monthly reports: engagement from recordings and class files, reviewed by mentors first', () => {
  let h: Harness;
  let admin: Client;
  let sara: Client;
  let dawit: Client;
  let student: Client;
  let nahom: PublicUser;
  let math: Course;
  let science: Course;
  const sessionId = (course: Course) => `${course.id}_20261221T2100Z`;
  const reportId = () => `${nahom.id}__${MONTH}`;
  const files = (purpose: string, courseId: string) => h.store.find<StoredFile>(C.files, { purpose, courseId });
  const open = (client: Client, fileId: string) => fetch(`${h.baseUrl}/api/files/${fileId}`, { headers: { cookie: client.cookie } }).then((r) => r.arrayBuffer());
  const play = (client: Client, course: Course, range: string) =>
    fetch(`${h.baseUrl}/api/student/recordings/${sessionId(course)}/video`, { headers: { cookie: client.cookie, range } }).then((r) => r.arrayBuffer());
  const reviewEmails = () => h.mailer.sent.filter((e) => /Monthly progress reports to review/.test(e.subject));

  before(async () => {
    h = await startHarness('2026-12-08T12:00:00Z');
    admin = new Client(h);
    const creds = await seedAdmin(h);
    await admin.login(creds.username, creds.password);
    await admin.put('/api/admin/settings', { timezone: NY, reportDelivery: 'review' });
    const mentor = async (username: string, displayName: string, subject: string) =>
      (await admin.post<{ user: PublicUser }>('/api/admin/users', { role: 'mentor', username, password: 'mentor-pass-1', displayName, email: `${username}@example.org`, subjects: [subject], timezone: NY }, 201)).user;
    const saraUser = await mentor('sara', 'Sara Bekele', 'Math');
    const dawitUser = await mentor('dawit', 'Dawit Alemu', 'Science');
    const created = await admin.post<{ user: PublicUser; password: string }>('/api/admin/users', { role: 'student', username: 'nahom', displayName: 'Nahom Tadesse', grade: 9, parentEmails: 'tigist@example.com', timezone: NY, createMatchRequest: false }, 201);
    nahom = created.user;
    const course = (subject: string, mentorId: string) =>
      admin.post<Course>('/api/admin/courses', { title: `${subject} with Nahom`, subject, gradeLevel: 9, mentorId, studentIds: [nahom.id], schedule: [{ weekday: 1, startTime: '16:00', durationMinutes: 60 }], timezone: NY, meetingUrl: '', startDate: '2026-12-01' }, 201);
    math = await course('Math', saraUser.id);
    science = await course('Science', dawitUser.id);
    sara = new Client(h);
    await sara.login('sara', 'mentor-pass-1');
    dawit = new Client(h);
    await dawit.login('dawit', 'mentor-pass-1');
    student = new Client(h);
    await student.login('nahom', created.password);

    // Monday Dec 21: both classes take place, each with a recording, slides and a worksheet.
    h.clock.now = new Date('2026-12-21T22:30:00Z');
    await sara.form(`/api/mentor/sessions/${sessionId(math)}/report`, heldReport({ date: '2026-12-21', attendance: { [nahom.id]: 'present' } }));
    await dawit.form(`/api/mentor/sessions/${sessionId(science)}/report`, heldReport({ date: '2026-12-21', recordingUrl: 'https://drive.google.com/file/d/1ScienceVideo2026/view', attendance: { [nahom.id]: 'present' } }));
  });
  after(() => h.close());

  it('records what the student opens: the recording from its start, and the worksheet; not the mentor, not seeking', async () => {
    await play(student, math, 'bytes=500-'); // a seek alone isn't a new viewing
    assert.equal((await h.store.find(C.engagement, {})).length, 0);
    await play(student, math, 'bytes=0-');
    await play(student, math, 'bytes=0-'); // watching again counts once
    const [mathWorksheet] = await files('homework', math.id);
    const [mathSlides] = await files('slides', math.id);
    const [scienceWorksheet] = await files('homework', science.id);
    await open(student, mathWorksheet.id);
    await open(sara, mathSlides.id); // the mentor opening their own slides doesn't count
    await open(dawit, scienceWorksheet.id);
    const marks = (await h.store.find<{ kind: string; studentId: string }>(C.engagement, {})).map((m) => `${m.kind}:${m.studentId === nahom.id}`).sort();
    assert.deepEqual(marks, ['recording:true', 'worksheet:true']);
  });

  it('puts per-class engagement in the report, and asks each mentor once to review', async () => {
    h.clock.now = new Date('2027-01-01T12:00:00Z');
    await admin.post('/api/admin/reports/generate', { month: MONTH });
    const { report } = await admin.get<ReportDetail>(`/api/admin/reports/${reportId()}`);
    assert.equal(report.status, 'draft');
    const byCourse = Object.fromEntries(report.metrics.courses.map((c) => [c.courseId, c]));
    assert.deepEqual(byCourse[math.id].engagement, { recordingsAvailable: 1, recordingsWatched: 1, slidesAvailable: 1, slidesOpened: 0, worksheetsAvailable: 1, worksheetsOpened: 1 });
    assert.deepEqual(byCourse[science.id].engagement, { recordingsAvailable: 1, recordingsWatched: 0, slidesAvailable: 1, slidesOpened: 0, worksheetsAvailable: 1, worksheetsOpened: 0 });
    assert.deepEqual([byCourse[math.id].classesAttended, byCourse[math.id].classesScheduled, byCourse[math.id].homeworkAssigned], [1, 1, 1]);

    assert.deepEqual(reviewEmails().map((e) => e.to[0]).sort(), ['dawit@example.org', 'sara@example.org']);
    assert.match(reviewEmails()[0].text, /1 monthly progress report is ready for your review \(December 2026\)/);
    assert.match(reviewEmails()[0].text, /https:\/\/lms\.example\.org\/mentor\/reports\?month=2026-12/);
    await admin.post('/api/admin/reports/generate', { month: MONTH });
    assert.equal(reviewEmails().length, 2, 'rebuilding drafts does not ask again');
  });

  it('shows each mentor only their own class in the report', async () => {
    const mine = await sara.get<{ month: string; items: MentorReportItem[] }>(`/api/mentor/reports?month=${MONTH}`);
    assert.deepEqual(mine.items.map((i) => [i.studentName, i.courseId, i.status]), [['Nahom Tadesse', math.id, 'draft']]);
    assert.equal(mine.items[0].course.engagement?.recordingsWatched, 1);
    assert.equal((await sara.get<{ month: string }>('/api/mentor/reports')).month, MONTH, 'defaults to last month');
    assert.deepEqual((await dawit.get<{ items: MentorReportItem[] }>(`/api/mentor/reports?month=${MONTH}`)).items.map((i) => i.courseId), [science.id]);
  });

  it("saves the mentor's note for their class only, and puts it in the email to parents", async () => {
    await dawit.post(`/api/mentor/reports/${reportId()}/review`, { courseId: math.id, note: 'Not my class' }, 403);
    await student.post(`/api/mentor/reports/${reportId()}/review`, { courseId: math.id }, 403);
    await sara.post(`/api/mentor/reports/${reportId()}/review`, { courseId: math.id, note: 'x'.repeat(1001) }, 400);
    await sara.post(`/api/mentor/reports/${reportId()}/review`, { courseId: math.id, note: 'Nahom worked hard on fractions.' });

    const [row] = await admin.get<ReportRow[]>(`/api/admin/reports?month=${MONTH}`);
    assert.deepEqual(row.mentorReviews.map((r) => [r.courseId, r.reviewed, r.note]), [
      [math.id, true, 'Nahom worked hard on fractions.'],
      [science.id, false, undefined],
    ]);
    const detail = await admin.get<ReportDetail>(`/api/admin/reports/${reportId()}`);
    assert.match(detail.email.html, /Nahom worked hard on fractions\./);
    assert.match(detail.email.html, /Sara/);
    assert.match(detail.email.html, /Class recordings watched/);
    assert.match(detail.email.html, /Homework worksheets opened/);
  });

  it('keeps a report as sent once the team has emailed it', async () => {
    await admin.post(`/api/admin/reports/${reportId()}/send`);
    const res = await dawit.post(`/api/mentor/reports/${reportId()}/review`, { courseId: science.id, note: 'Late' }, 400);
    assert.match(res.error, /already been sent/);
    const sent = h.mailer.sent.findLast((e) => e.to.includes('tigist@example.com'));
    assert.match(sent!.text, /Nahom worked hard on fractions\./);
  });
});
