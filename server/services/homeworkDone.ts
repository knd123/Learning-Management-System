import type { ClassSession, Course, Homework, LastHomeworkCheck, Submission } from '../../shared/types.ts';
import { C } from '../db/store.ts';
import type { Deps } from '../deps.ts';

/**
 * Students can hand homework in online, or bring it done to class: the mentor marks it, and it
 * counts like any other hand-in on the dashboards, in the missed-homework check and in reports.
 */

const submissionId = (homeworkId: string, studentId: string) => `${homeworkId}__${studentId}`;

/** Marks homework as done in class. A hand-in that already exists is left as it is. */
export async function markDoneInClass(deps: Deps, homework: Homework, studentId: string, mentorId: string, session?: ClassSession): Promise<void> {
  const now = deps.now().toISOString();
  await deps.store.createIfAbsent<Submission>(C.submissions, {
    id: submissionId(homework.id, studentId),
    homeworkId: homework.id,
    courseId: homework.courseId,
    studentId,
    text: '',
    attachments: [],
    submittedAt: session?.startAt || now,
    updatedAt: now,
    reviewedAt: now,
    reviewedBy: mentorId,
    inClass: { markedBy: mentorId, markedAt: now, ...(session ? { sessionId: session.id } : {}) },
  });
}

/** Takes the mark back. Work the student uploaded, or a grade, stays. */
export async function clearDoneInClass(deps: Deps, submission: Submission): Promise<void> {
  if (!submission.inClass) return;
  const hasMore = submission.text || submission.attachments.length || typeof submission.score === 'number' || submission.feedback;
  if (hasMore) await deps.store.patch<Submission>(C.submissions, submission.id, { inClass: undefined });
  else await deps.store.remove(C.submissions, submission.id);
}

/** The homework set before this class: what the student was asked to bring to it. */
export async function lastHomeworkBefore(deps: Deps, session: ClassSession): Promise<Homework | undefined> {
  if (session.report?.lastHomework) return (await deps.store.get<Homework>(C.homework, session.report.lastHomework.homeworkId)) || undefined;
  const newest = await deps.store.findLatest<Homework>(C.homework, { courseId: session.courseId }, 'assignedAt', 5);
  return newest.filter((hw) => hw.sessionId !== session.id && hw.assignedAt < session.startAt).sort((a, b) => b.assignedAt.localeCompare(a.assignedAt))[0];
}

/** Students who handed the homework in without this class's mark (online, or marked elsewhere). */
export async function alreadyDone(deps: Deps, homework: Homework, session: ClassSession, studentIds: string[]): Promise<string[]> {
  const subs = await Promise.all(studentIds.map((id) => deps.store.get<Submission>(C.submissions, submissionId(homework.id, id))));
  return studentIds.filter((_, i) => subs[i] && subs[i]!.inClass?.sessionId !== session.id);
}

/**
 * Saves the mentor's answer to "Was the last homework done?" from the class report. Students who were
 * absent, or whom the mentor didn't answer for, are left out unless they had already handed it in.
 */
export async function saveLastHomework(deps: Deps, session: ClassSession, course: Course, homework: Homework, done: Record<string, unknown>, present: (studentId: string) => boolean, mentorId: string): Promise<LastHomeworkCheck> {
  const status: LastHomeworkCheck['status'] = {};
  for (const studentId of course.studentIds) {
    const existing = await deps.store.get<Submission>(C.submissions, submissionId(homework.id, studentId));
    const markedHere = existing?.inClass?.sessionId === session.id;
    if (existing && !markedHere) {
      status[studentId] = existing.inClass ? 'in_class' : 'online';
      continue;
    }
    const answer = present(studentId) ? done[studentId] : undefined;
    if (answer === true) {
      if (!existing) await markDoneInClass(deps, homework, studentId, mentorId, session);
      status[studentId] = 'in_class';
    } else {
      if (existing) await clearDoneInClass(deps, existing);
      if (answer === false) status[studentId] = existing?.attachments.length || existing?.text ? 'online' : 'not_done';
    }
  }
  return { homeworkId: homework.id, title: homework.title, status };
}
