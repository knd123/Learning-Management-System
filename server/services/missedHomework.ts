import { HOMEWORK_BRING_DAYS, homeworkPastDue } from '../../shared/classes.ts';
import type { Course, Homework, Settings, Submission } from '../../shared/types.ts';
import type { UserRecord } from '../auth.ts';
import { C } from '../db/store.ts';
import type { Deps } from '../deps.ts';
import { coursesFor, firstName } from './access.ts';
import { emailButton, emailLayout, emailList, escapeHtml, sendEmail } from './email.ts';

/** Parents are emailed when their child has not handed in this many homework assignments in a row. */
export const MISSED_HOMEWORK_STREAK = 3;

/** Homework may be brought to the next class instead, so it is only missed a week after its due date. */
const GRACE_MS = HOMEWORK_BRING_DAYS * 86_400_000;
const beforeGrace = (iso: string | Date) => new Date(new Date(iso).getTime() - GRACE_MS).toISOString();

const MARK_ID = 'missed_homework_checked';

/** When the check last ran, and when counting began (its first run). */
interface CheckMark {
  id: string;
  at: string;
  countFrom: string;
}

/** The assignments the last email was about, so each run of three missed is emailed once. */
interface MissedHomeworkRecord {
  id: string; // `missedhw_${studentId}`
  homeworkIds: string[];
  sentAt: string;
}

function dueMoment(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso));
}

/**
 * Emails a student's parents when the student's last three homework assignments (across their
 * classes, by due date) were neither handed in online by the due date nor marked done in class
 * in the week after. It only looks at students with homework that became missed since the last run, so it reads a handful of
 * documents a day. Another email goes out after three more missed in a row, not on every one.
 */
export async function sendMissedHomeworkReminders(deps: Deps, settings: Settings): Promise<number> {
  const now = deps.now();
  const mark = await deps.store.get<CheckMark>(C.meta, MARK_ID);
  // The first run starts the count: only homework due from then on counts as missed, so
  // homework missed before this existed never leads to an email.
  const countFrom = mark?.countFrom || now.toISOString();
  await deps.store.put<CheckMark>(C.meta, { id: MARK_ID, at: now.toISOString(), countFrom });
  if (!mark || new Date(mark.at) >= now) return 0;

  const justDue = await deps.store.findRange<Homework>(C.homework, {}, { field: 'dueAt', from: beforeGrace(mark.at), to: beforeGrace(now) });
  const studentIds = new Set<string>();
  const courses = new Map<string, Course | null>();
  for (const hw of justDue) {
    if (!courses.has(hw.courseId)) courses.set(hw.courseId, await deps.store.get<Course>(C.courses, hw.courseId));
    const course = courses.get(hw.courseId);
    if (!course?.active) continue;
    for (const studentId of course.studentIds) {
      if (studentIds.has(studentId)) continue;
      if (!(await deps.store.get<Submission>(C.submissions, `${hw.id}__${studentId}`))) studentIds.add(studentId);
    }
  }

  let sent = 0;
  for (const studentId of studentIds) {
    const student = await deps.store.get<UserRecord>(C.users, studentId);
    const parentEmails = student?.parentEmails || [];
    if (!student?.active || student.role !== 'student' || !parentEmails.length) continue;
    const missed = await missedStreak(deps, student, now, countFrom);
    if (!missed) continue;
    const recordId = `missedhw_${student.id}`;
    const last = await deps.store.get<MissedHomeworkRecord>(C.locks, recordId);
    if (last && missed.some(({ homework }) => last.homeworkIds.includes(homework.id))) continue;
    await deps.store.put<MissedHomeworkRecord>(C.locks, { id: recordId, homeworkIds: missed.map(({ homework }) => homework.id), sentAt: now.toISOString() });
    await emailParents(deps, settings, student, parentEmails, missed);
    sent++;
  }
  return sent;
}

/** The student's last three past-due assignments (due since counting began), if none of them was handed in. */
async function missedStreak(deps: Deps, student: UserRecord, now: Date, countFrom: string): Promise<Array<{ homework: Homework; course: Course }> | null> {
  const courses = await coursesFor(deps, student);
  // A few newest per class is enough: the last week's may still be brought to class.
  const lists = await Promise.all(
    courses.map(async (course) => (await deps.store.findLatest<Homework>(C.homework, { courseId: course.id }, 'assignedAt', MISSED_HOMEWORK_STREAK + 7)).map((homework) => ({ homework, course }))),
  );
  const pastDue = lists
    .flat()
    .filter(({ homework }) => homework.dueAt && homework.dueAt >= countFrom && homeworkPastDue(homework, now))
    .sort((a, b) => b.homework.dueAt!.localeCompare(a.homework.dueAt!))
    .slice(0, MISSED_HOMEWORK_STREAK);
  if (pastDue.length < MISSED_HOMEWORK_STREAK) return null;
  for (const { homework } of pastDue) {
    if (await deps.store.get<Submission>(C.submissions, `${homework.id}__${student.id}`)) return null;
  }
  return pastDue.reverse(); // oldest first, for the email
}

async function emailParents(deps: Deps, settings: Settings, student: UserRecord, to: string[], missed: Array<{ homework: Homework; course: Course }>) {
  const name = firstName(student.displayName);
  const tz = student.timezone || settings.timezone;
  const items = missed.map(({ homework, course }) => `${course.subject}: ${homework.title} (due ${dueMoment(homework.dueAt!, tz)})`);
  const link = `${deps.appUrl}/parent/students/${student.id}`;
  const intro = `${name} has not handed in the last ${MISSED_HOMEWORK_STREAK} homework assignments, online or in class:`;
  const why = `Homework after each class helps ${name} remember what was taught and practise it before the next class, and it prepares ${name} for the monthly quiz. Could you help by reminding ${name} to do each assignment within 24 hours of class?`;
  const how = `There are two easy ways to finish homework. Do it on paper and bring the pages to the next class, where the mentor marks it as done. Or sign in, open Homework, choose the assignment, tap "Attach photos or files" to add a photo of each page, and tap "Hand in homework". The assignments above can still be handed in.`;
  const contact = `Questions? Reply to this email or write to us at ${settings.adminNotificationEmail}.`;
  await sendEmail(
    deps,
    'missed_homework',
    {
      to,
      subject: `${name} has missed ${MISSED_HOMEWORK_STREAK} homework assignments in a row`,
      text: ['Hello,', '', intro, ...items.map((i) => `- ${i}`), '', why, '', how, '', link, '', contact, '', `Thank you,`, settings.organizationName].join('\n'),
      html: emailLayout(
        `${name} has missed ${MISSED_HOMEWORK_STREAK} homework assignments`,
        `<p style="line-height:1.6">Hello,</p><p style="line-height:1.6">${escapeHtml(intro)}</p>${emailList(items)}<p style="line-height:1.6">${escapeHtml(why)}</p><p style="line-height:1.6">${escapeHtml(how)}</p>${emailButton(link, `See ${name}'s homework`)}<p style="color:#55605c;font-size:13px">${escapeHtml(contact)}</p>`,
        settings.organizationName,
      ),
    },
    student.id,
  );
}
