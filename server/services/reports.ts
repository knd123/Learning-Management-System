import { topicLines } from './reportText.ts';
import type { MentorReviewStatus } from '../../shared/api.ts';
import type { Course, ParentReport, Settings } from '../../shared/types.ts';
import type { UserRecord } from '../auth.ts';
import { C } from '../db/store.ts';
import type { Deps } from '../deps.ts';
import { firstName } from './access.ts';
import { templateNarrative } from './ai.ts';
import { emailButton, emailLayout, escapeHtml, sendEmail } from './email.ts';
import { notify } from './notifications.ts';
import { studentMonthMetrics } from './progress.ts';
import { monthLabel } from './quizzes.ts';

export const reportIdFor = (studentId: string, month: string) => `${studentId}__${month}`;

/** Builds (or rebuilds) a student's monthly parent report as a draft. */
export async function generateParentReport(deps: Deps, student: UserRecord, month: string, settings: Settings): Promise<ParentReport> {
  const metrics = await studentMonthMetrics(deps, student, month, settings);
  const now = deps.now().toISOString();
  const existing = await deps.store.get<ParentReport>(C.reports, reportIdFor(student.id, month));
  const input = {
    studentFirstName: firstName(student.displayName),
    grade: student.grade,
    monthLabel: monthLabel(month),
    metrics,
    organizationName: settings.organizationName,
  };
  let narrative = templateNarrative(input);
  let generatedBy: ParentReport['generatedBy'] = 'template';
  let error: string | undefined;
  if (metrics.courses.length && deps.ai.enabled) {
    try {
      narrative = await deps.ai.writeReport(input);
      generatedBy = 'ai';
    } catch (err) {
      error = `AI writing failed, used the standard template instead: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  const report: ParentReport = {
    id: reportIdFor(student.id, month),
    studentId: student.id,
    month,
    status: metrics.courses.length ? 'draft' : 'skipped',
    metrics,
    narrative,
    generatedBy,
    recipients: student.parentEmails || [],
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    error: metrics.courses.length ? error : 'No classes, homework or quizzes this month.',
  };
  await deps.store.put(C.reports, report);
  return report;
}

const percent = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);

/** The mentors' notes for the family, in the order of the classes. */
export function mentorNotes(report: ParentReport): Array<{ courseTitle: string; note: string; mentorFirstName: string }> {
  return report.metrics.courses
    .map((c) => ({ courseTitle: c.courseTitle, note: report.mentorReviews?.[c.courseId]?.note?.trim() || '', mentorFirstName: firstName(c.mentorName) }))
    .filter((n) => n.note);
}

export function renderReportEmail(report: ParentReport, student: UserRecord, settings: Settings): { subject: string; text: string; html: string } {
  const m = report.metrics;
  const name = firstName(student.displayName);
  const label = monthLabel(report.month);
  const subject = `${name}'s progress report — ${label}`;

  const list = (items: string[]) => items.map((i) => `<li style="margin:0 0 6px">${escapeHtml(i)}</li>`).join('');
  const row = (k: string, v: string) =>
    `<tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#55605c">${escapeHtml(k)}</td><td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:600;text-align:right">${escapeHtml(v)}</td></tr>`;
  const anyQuiz = m.courses.some((c) => c.quizScore !== null);
  // Each class: who teaches it, how it went and what was taught.
  const classes = m.courses.map((c) => ({
    title: c.courseTitle,
    mentor: c.mentorName,
    figures: [
      c.classesScheduled ? `Attended ${c.classesAttended} of ${c.classesScheduled}` : '',
      c.homeworkAssigned ? `Homework done ${c.homeworkSubmitted} of ${c.homeworkAssigned}` : '',
      c.quizScore !== null ? `Quiz ${c.quizScore}%` : '',
      ...Object.entries(c.topicBreakdown).map(([t, s]) => `${t}: ${s.correct}/${s.total}`),
    ].filter(Boolean),
    topics: topicLines(c.topicsCovered),
  }));
  const classBlocks = classes
    .map(
      (c) =>
        `<div style="border:1px solid #eee;border-radius:10px;padding:12px 14px;margin:0 0 12px;font-size:14px;line-height:1.5"><strong>${escapeHtml(c.title)}</strong><br><span style="color:#6b7470;font-size:13px">Mentor: ${escapeHtml(c.mentor)}${c.figures.length ? `<br>${c.figures.map(escapeHtml).join(' · ')}` : ''}</span>${
          c.topics.length ? `<p style="margin:10px 0 4px;font-weight:600">What was taught</p><ul style="margin:0;padding-left:20px">${c.topics.map((t) => `<li style="margin:0 0 4px">${escapeHtml(t)}</li>`).join('')}</ul>` : ''
        }</div>`,
    )
    .join('');
  const notes = mentorNotes(report);
  const e = m.engagement;
  const engagementRows = e
    ? [
        e.recordingsAvailable ? row('Class recordings watched', `${e.recordingsWatched} of ${e.recordingsAvailable}`) : '',
        e.slidesAvailable ? row('Class slides opened', `${e.slidesOpened} of ${e.slidesAvailable}`) : '',
        e.worksheetsAvailable ? row('Homework worksheets opened', `${e.worksheetsOpened} of ${e.worksheetsAvailable}`) : '',
      ].join('')
    : '';

  const html = emailLayout(
    `${name}'s monthly progress — ${label}`,
    `<p style="line-height:1.6;margin:0 0 20px">${escapeHtml(report.narrative.summary)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eee;border-radius:10px;margin:0 0 20px;font-size:14px">
${row('Classes attended', m.classesScheduled ? `${m.classesAttended} of ${m.classesScheduled} (${percent(m.attendanceRate)})` : 'No classes held')}
${row('Homework done', m.homeworkAssigned ? `${m.homeworkSubmitted} of ${m.homeworkAssigned}` : 'None assigned')}
${row('Homework on time', m.homeworkAssigned ? `${m.homeworkOnTime} of ${m.homeworkAssigned}` : '—')}
${row('Average homework grade', m.averageHomeworkScore === null ? 'Not graded yet' : `${m.averageHomeworkScore}%`)}
${row('Monthly quiz', anyQuiz ? m.courses.filter((c) => c.quizScore !== null).map((c) => `${c.subject} ${c.quizScore}%`).join(', ') : 'Not taken this month')}
${engagementRows}
</table>
${notes.length ? `<h2 style="font-size:16px;margin:0 0 8px">From ${name}'s mentor${notes.length > 1 ? 's' : ''}</h2>${notes.map((n) => `<p style="line-height:1.6;margin:0 0 12px;padding:12px 14px;background:#f4f7f5;border-radius:10px"><strong>${escapeHtml(n.courseTitle)}</strong><br>${escapeHtml(n.note)}<br><span style="color:#6b7470">— ${escapeHtml(n.mentorFirstName)}</span></p>`).join('')}` : ''}
${classBlocks ? `<h2 style="font-size:16px;margin:0 0 8px">This month's classes</h2>${classBlocks}` : ''}
<h2 style="font-size:16px;margin:20px 0 8px">Going well</h2><ul style="margin:0 0 18px;padding-left:20px;line-height:1.5">${list(report.narrative.strengths)}</ul>
<h2 style="font-size:16px;margin:0 0 8px">Areas to focus on</h2><ul style="margin:0 0 18px;padding-left:20px;line-height:1.5">${list(report.narrative.focusAreas)}</ul>
<h2 style="font-size:16px;margin:0 0 8px">How you can help at home</h2><ul style="margin:0 0 18px;padding-left:20px;line-height:1.5">${list(report.narrative.recommendations)}</ul>
<p style="color:#55605c;font-size:13px">Questions? Reply to this email or write to us at ${escapeHtml(settings.adminNotificationEmail)}.</p>`,
    settings.organizationName,
  );

  const text = [
    `${name}'s monthly progress — ${label}`,
    '',
    report.narrative.summary,
    '',
    `Classes attended: ${m.classesScheduled ? `${m.classesAttended} of ${m.classesScheduled}` : 'No classes held'}`,
    `Homework done: ${m.homeworkAssigned ? `${m.homeworkSubmitted} of ${m.homeworkAssigned}` : 'None assigned'}`,
    `Average homework grade: ${m.averageHomeworkScore === null ? 'Not graded yet' : `${m.averageHomeworkScore}%`}`,
    ...(e?.recordingsAvailable ? [`Class recordings watched: ${e.recordingsWatched} of ${e.recordingsAvailable}`] : []),
    ...(e?.slidesAvailable ? [`Class slides opened: ${e.slidesOpened} of ${e.slidesAvailable}`] : []),
    ...(e?.worksheetsAvailable ? [`Homework worksheets opened: ${e.worksheetsOpened} of ${e.worksheetsAvailable}`] : []),
    `Monthly quiz: ${anyQuiz ? m.courses.filter((c) => c.quizScore !== null).map((c) => `${c.subject} ${c.quizScore}%`).join(', ') : 'Not taken this month'}`,
    ...(notes.length ? ['', `From ${name}'s mentor${notes.length > 1 ? 's' : ''}:`, ...notes.map((n) => `${n.courseTitle}: ${n.note} — ${n.mentorFirstName}`)] : []),
    ...classes.flatMap((c) => ['', `${c.title} (mentor: ${c.mentor})`, ...(c.figures.length ? [c.figures.join(' · ')] : []), ...c.topics.map((t) => `- ${t}`)]),
    '',
    'Going well:',
    ...report.narrative.strengths.map((s) => `- ${s}`),
    '',
    'Areas to focus on:',
    ...report.narrative.focusAreas.map((s) => `- ${s}`),
    '',
    'How you can help at home:',
    ...report.narrative.recommendations.map((s) => `- ${s}`),
    '',
    `— ${settings.organizationName}`,
  ].join('\n');
  return { subject, text, html };
}

export async function sendParentReport(deps: Deps, report: ParentReport, settings: Settings): Promise<ParentReport> {
  const student = await deps.store.get<UserRecord>(C.users, report.studentId);
  if (!student) throw new Error('Student not found.');
  const recipients = student.parentEmails?.length ? student.parentEmails : report.recipients;
  const email = renderReportEmail(report, student, settings);
  const log = await sendEmail(deps, 'parent_report', { to: recipients, ...email }, report.id);
  const now = deps.now().toISOString();
  const updated: ParentReport = {
    ...report,
    recipients,
    status: log.status === 'failed' ? 'failed' : 'sent',
    sentAt: log.status === 'failed' ? report.sentAt : now,
    error: log.status === 'failed' ? log.error : undefined,
    updatedAt: now,
  };
  await deps.store.put(C.reports, updated);
  return updated;
}

/** Each class in a report, and whether its mentor has reviewed it. */
export function mentorReviewStatus(report: ParentReport): MentorReviewStatus[] {
  return report.metrics.courses.map((c) => {
    const review = report.mentorReviews?.[c.courseId];
    return { courseId: c.courseId, courseTitle: c.courseTitle, mentorName: c.mentorName, reviewed: Boolean(review), note: review?.note, reviewedAt: review?.reviewedAt };
  });
}

/**
 * When reports wait for review, tells each mentor (bell and email, once a month) that their
 * students' drafts are ready for them to check and add a note to.
 */
export async function askMentorsToReview(deps: Deps, month: string, settings: Settings): Promise<number> {
  if (settings.reportDelivery !== 'review') return 0;
  const drafts = await deps.store.find<ParentReport>(C.reports, { month, status: 'draft' });
  const byMentor = new Map<string, number>();
  for (const report of drafts) {
    for (const c of report.metrics.courses) {
      const course = await deps.store.get<Course>(C.courses, c.courseId);
      if (course?.active) byMentor.set(course.mentorId, (byMentor.get(course.mentorId) || 0) + 1);
    }
  }
  let asked = 0;
  const label = monthLabel(month);
  const link = `${deps.appUrl}/mentor/reports?month=${month}`;
  for (const [mentorId, count] of byMentor) {
    if (!(await deps.store.createIfAbsent(C.locks, { id: `report_review_${mentorId}_${month}`, createdAt: deps.now().toISOString() }))) continue;
    const mentor = await deps.store.get<UserRecord>(C.users, mentorId);
    if (!mentor?.active) continue;
    const what = `${count} monthly progress report${count === 1 ? ' is' : 's are'} ready for your review (${label}).`;
    const ask = 'Please check the figures for your class and add a short note for each family. The Abugida team sends the reports to parents after reviewing them.';
    await notify(deps, mentor.id, 'Monthly reports to review', `${what} ${ask}`, `/mentor/reports?month=${month}`);
    if (mentor.email) {
      await sendEmail(deps, 'report_review', {
        to: [mentor.email],
        subject: `Monthly progress reports to review: ${label}`,
        text: [`Hi ${firstName(mentor.displayName)},`, '', what, ask, '', link, '', `Thank you,`, settings.organizationName].join('\n'),
        html: emailLayout(`Monthly reports to review: ${label}`, `<p style="line-height:1.6">Hi ${escapeHtml(firstName(mentor.displayName))},</p><p style="line-height:1.6">${escapeHtml(what)} ${escapeHtml(ask)}</p>${emailButton(link, 'Review my reports')}`, settings.organizationName),
      }, `report_review_${month}`);
    }
    asked++;
  }
  return asked;
}
