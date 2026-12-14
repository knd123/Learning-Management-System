import type { NotHeldReason } from './types.ts';

/** How each reason for a class not taking place reads, on the mentor's form and in the team's notice. */
export const NOT_HELD_REASONS: Record<NotHeldReason, string> = {
  mentor_emergency: 'An emergency on the mentor’s side',
  student_emergency: 'An emergency on the student’s or family’s side',
  family_request: 'The family asked in advance to skip this class',
};

/** A make-up class can be up to this many days before or after the class it replaces. */
export const MAKEUP_DAYS_BEFORE = 7;
export const MAKEUP_DAYS_AFTER = 14;

/** Homework set in a class report is due this many hours after the report is sent. */
export const HOMEWORK_DUE_HOURS = 24;

/** The due date a class report sets for its homework: 24 hours after it is sent, rounded up to the hour. */
export function defaultHomeworkDue(sentAt: number): Date {
  const hour = 3_600_000;
  return new Date(Math.ceil((sentAt + HOMEWORK_DUE_HOURS * hour) / hour) * hour);
}

/** Longest topic title in a class report: it is one line in the monthly parent report. */
export const MAX_TOPIC_TITLE = 80;

/** Why a class report's topic title won't do, or undefined. It must name the topic, not just the subject. */
export function topicTitleProblem(title: string, subject: string): string | undefined {
  const t = title.trim();
  if (!t) return 'Add the title of the topic covered. If you don’t see that box, refresh the page.';
  if (t.length > MAX_TOPIC_TITLE) return `Keep the topic title to ${MAX_TOPIC_TITLE} characters. The details go in “What did you cover?”`;
  const general = [...subject.split('/'), subject, 'class', 'lesson', 'review', 'revision', 'homework', 'exercises'].map((s) => s.trim().toLowerCase());
  if (t.replace(/[^\p{L}]/gu, '').length < 3 || general.includes(t.toLowerCase())) return 'Name the topic itself in the title, for example “Adding fractions with unlike denominators”.';
  return undefined;
}

/** What a class covered, title and details together, for the AI that writes homework and quizzes. */
export function coveredText(report: { topicTitle?: string; topicsCovered: string }): string {
  return report.topicTitle && report.topicTitle !== report.topicsCovered ? `${report.topicTitle}: ${report.topicsCovered}` : report.topicsCovered;
}

/**
 * Homework can be handed in online by its due date, or brought done to the next class. Classes are
 * weekly or more often, so it only counts as past due (or missed) a week after the due date.
 */
export const HOMEWORK_BRING_DAYS = 7;

export function homeworkPastDue(homework: { dueAt?: string }, now: Date): boolean {
  return Boolean(homework.dueAt) && now.getTime() > new Date(homework.dueAt!).getTime() + HOMEWORK_BRING_DAYS * 86_400_000;
}

/** On time: handed in online by the due date, or shown to the mentor at the next class. */
export function homeworkOnTime(homework: { dueAt?: string }, submission: { submittedAt: string; inClass?: { sessionId?: string } }): boolean {
  if (!homework.dueAt || submission.submittedAt <= homework.dueAt || submission.inClass?.sessionId) return true;
  return Boolean(submission.inClass) && !homeworkPastDue(homework, new Date(submission.submittedAt));
}

/** Largest slides file or homework worksheet a mentor can upload, in MB (each file). */
export const MAX_CLASS_FILE_MB = 5;

/** "4.2 MB": a file size for messages about the limit. */
export function megabytes(bytes: number): string {
  return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
}

/** What's wrong with a slides file or worksheet that is over the limit, if anything. */
export function classFileProblem(file: { name?: string; originalname?: string; size: number }, kind: 'slides' | 'worksheet'): string | null {
  if (file.size <= MAX_CLASS_FILE_MB * 1024 * 1024) return null;
  const name = file.name || file.originalname || 'The file';
  return kind === 'slides'
    ? `The slides file “${name}” is ${megabytes(file.size)}. Slides can be up to ${MAX_CLASS_FILE_MB} MB: save them as a PDF or make the pictures smaller.`
    : `The worksheet “${name}” is ${megabytes(file.size)}. Worksheets can be up to ${MAX_CLASS_FILE_MB} MB each: save it as a PDF or take a smaller photo.`;
}

// --- Asking to move a class -----------------------------------------------------------

/** Students and parents can ask to move a class up to this many hours before it starts. */
export const RESCHEDULE_NOTICE_HOURS = 48;
/** The new time must give the mentor at least this many hours. */
export const RESCHEDULE_MIN_LEAD_HOURS = 24;
/** And be within this many days of the class it replaces. */
export const RESCHEDULE_MAX_DAYS = 30;
/** A first proposal, and one more round if it doesn't work: then the class keeps its time. */
export const RESCHEDULE_MAX_PROPOSALS = 2;

/** Whether the family can still ask to move this class: a one-on-one class, not cancelled, at least 48 hours away. */
export function canAskToMove(session: { startAt: string; status: string; classType: string }, now: number): boolean {
  return session.status !== 'cancelled' && session.classType === 'one_on_one' && new Date(session.startAt).getTime() - now >= RESCHEDULE_NOTICE_HOURS * 3_600_000;
}
