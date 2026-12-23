import crypto from 'node:crypto';
import type { ClassSession, Course, Homework, Quiz, QuizAttempt, QuizSession, Settings, StudentQuizView, TopicScore } from '../../shared/types.ts';
import { addDaysYmd, addMonths, monthInZone, monthStartUtc, zonedTimeToUtc } from '../../shared/time.ts';
import { coveredText } from '../../shared/classes.ts';
import { C } from '../db/store.ts';
import type { Deps } from '../deps.ts';
import { badRequest } from '../http.ts';
import type { GeneratedQuestion, QuizGenInput } from './ai.ts';
import { currentCurriculum } from './curriculum.ts';

export const quizIdFor = (courseId: string, month: string) => `${courseId}__${month}`;
export const attemptIdFor = (quizId: string, studentId: string) => `${quizId}__${studentId}`;

export async function homeworkInMonth(deps: Deps, courseId: string, month: string, timeZone: string): Promise<Homework[]> {
  const inMonth = await deps.store.findRange<Homework>(C.homework, { courseId }, { field: 'assignedAt', from: monthStartUtc(month, timeZone).toISOString(), to: monthStartUtc(addMonths(month, 1), timeZone).toISOString() });
  return inMonth
    .filter((h) => monthInZone(new Date(h.assignedAt), timeZone) === month)
    .sort((a, b) => a.assignedAt.localeCompare(b.assignedAt));
}

export async function topicsInMonth(deps: Deps, courseId: string, month: string, timeZone: string): Promise<string[]> {
  const sessions = await deps.store.findRange<ClassSession>(C.sessions, { courseId }, { field: 'startAt', from: monthStartUtc(month, timeZone).toISOString(), to: monthStartUtc(addMonths(month, 1), timeZone).toISOString() });
  return sessions
    .filter((s) => s.report && monthInZone(new Date(s.startAt), timeZone) === month)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .map((s) => coveredText(s.report!))
    .filter(Boolean);
}

/** Quizzes close when the monthly parent reports are prepared. */
export function quizClosesAt(month: string, settings: Settings): Date {
  const nextMonthStart = `${addMonths(month, 1)}-01`;
  return zonedTimeToUtc(addDaysYmd(nextMonthStart, Math.max(0, settings.reportDay - 1)), '00:00', settings.timezone);
}

export function effectiveStatus(quiz: Quiz, now: Date): Quiz['status'] {
  if (quiz.status === 'published' && new Date(quiz.closesAt) <= now) return 'closed';
  return quiz.status;
}

/**
 * Builds the monthly competency quiz for a class from the homework assigned
 * that month, the topics logged in class reports and the class curriculum.
 */
export async function generateMonthlyQuiz(
  deps: Deps,
  course: Course,
  month: string,
  settings: Settings,
  opts: { publish: boolean; background?: boolean },
): Promise<Quiz> {
  const id = quizIdFor(course.id, month);
  const existing = await deps.store.get<Quiz>(C.quizzes, id);
  if (existing) {
    const attempts = await deps.store.find<QuizAttempt>(C.attempts, { quizId: id });
    if (attempts.length) throw badRequest('Students have already taken this quiz, so it cannot be regenerated.');
  }
  const source = await quizSource(deps, course, month, settings);
  if (!source) throw badRequest('There is no homework or class report for this month yet, so there is nothing to build a quiz from.');
  return saveMonthlyQuiz(deps, course, month, settings, source, await deps.ai.generateQuiz(source.input, { background: opts.background }), opts);
}

/** What a class's monthly quiz is built from: that month's homework and class topics, and its curriculum. Null when there is nothing yet. */
export interface QuizSource {
  input: QuizGenInput;
  homeworkIds: string[];
  curriculumId?: string;
}

export async function quizSource(deps: Deps, course: Course, month: string, settings: Settings): Promise<QuizSource | null> {
  const [homework, sessionTopics, curriculum] = await Promise.all([
    homeworkInMonth(deps, course.id, month, settings.timezone),
    topicsInMonth(deps, course.id, month, settings.timezone),
    currentCurriculum(deps, course.id),
  ]);
  if (!homework.length && !sessionTopics.length) return null;
  return {
    input: {
      courseTitle: course.title,
      subject: course.subject,
      gradeLevel: course.gradeLevel,
      month,
      questionCount: Math.min(10, settings.quizQuestionCount),
      homework: homework.map((h) => ({ title: h.title, instructions: h.instructions })),
      sessionTopics,
      curriculum: curriculum?.content,
    },
    homeworkIds: homework.map((h) => h.id),
    curriculumId: curriculum?.id,
  };
}

export async function saveMonthlyQuiz(
  deps: Deps,
  course: Course,
  month: string,
  settings: Settings,
  source: Pick<QuizSource, 'homeworkIds' | 'curriculumId'>,
  generated: GeneratedQuestion[],
  opts: { publish: boolean },
): Promise<Quiz> {
  const now = deps.now().toISOString();
  const quiz: Quiz = {
    id: quizIdFor(course.id, month),
    courseId: course.id,
    month,
    title: `${course.subject} monthly check-in — ${monthLabel(month)}`,
    status: opts.publish ? 'published' : 'draft',
    questions: generated.map((q) => ({ ...q, id: crypto.randomUUID().slice(0, 8) })),
    sourceHomeworkIds: source.homeworkIds,
    curriculumId: source.curriculumId,
    generatedBy: 'ai',
    closesAt: quizClosesAt(month, settings).toISOString(),
    createdAt: now,
    publishedAt: opts.publish ? now : undefined,
  };
  await deps.store.put(C.quizzes, quiz);
  return quiz;
}

export function gradeAttempt(quiz: Quiz, answers: number[]): Pick<QuizAttempt, 'correct' | 'total' | 'score' | 'topicBreakdown'> {
  const topicBreakdown: Record<string, TopicScore> = {};
  let correct = 0;
  quiz.questions.forEach((q, i) => {
    const ok = answers[i] === q.answerIndex;
    if (ok) correct++;
    const t = (topicBreakdown[q.topic] ??= { correct: 0, total: 0 });
    t.total++;
    if (ok) t.correct++;
  });
  const total = quiz.questions.length;
  return { correct, total, score: total ? Math.round((100 * correct) / total) : 0, topicBreakdown };
}

/**
 * What a student sees of a quiz: no questions before the timed sitting starts,
 * questions without answers during it, and answers + explanations afterwards.
 */
export function studentQuizView(
  quiz: Quiz,
  courseTitle: string,
  now: Date,
  attempt: QuizAttempt | null | undefined,
  session: QuizSession | null | undefined,
  timeLimitMinutes: number,
): StudentQuizView {
  const reveal = Boolean(attempt);
  const showQuestions = reveal || session?.status === 'active';
  return {
    id: quiz.id,
    courseId: quiz.courseId,
    courseTitle,
    month: quiz.month,
    title: quiz.title,
    status: effectiveStatus(quiz, now),
    closesAt: quiz.closesAt,
    questionCount: quiz.questions.length,
    timeLimitMinutes,
    questions: showQuestions
      ? quiz.questions.map((q) => ({
          id: q.id,
          prompt: q.prompt,
          options: q.options,
          topic: q.topic,
          ...(reveal ? { answerIndex: q.answerIndex, explanation: q.explanation } : {}),
        }))
      : [],
    session:
      !attempt && session?.status === 'active'
        ? { startedAt: session.startedAt, deadline: session.deadline, remainingSeconds: Math.max(0, Math.round((new Date(session.deadline).getTime() - now.getTime()) / 1000)), answers: session.answers }
        : undefined,
    attempt: attempt || undefined,
  };
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
