import { CheckCircle2, Clock, Paperclip } from 'lucide-react';
import { Link } from 'react-router';
import { PARENT_HOMEWORK_FILES, type HomeworkStatus, type HomeworkView } from '../../shared/api.ts';
import type { Submission } from '../../shared/types.ts';
import { fmtDateTime, fmtRelative, fmtShortDay } from '../lib/format.ts';
import { AttachmentList } from './Attachments.tsx';
import { Badge } from './ui.tsx';

/** Homework the mentor saw finished in class, with nothing uploaded. */
export const doneInClass = (submission?: Submission) => Boolean(submission?.inClass && !submission.attachments.length && !submission.text);

/** "Handed in Mon, Dec 7, 4:00 PM", or "Done in class, Mon, Dec 7". */
export function handedInText(submission: Submission): string {
  return doneInClass(submission) ? `Done in class, ${fmtShortDay(submission.submittedAt)}` : `Handed in ${fmtDateTime(submission.submittedAt)}`;
}

/** The due date, or after it, that the work can still be brought to the next class. */
export function homeworkDueText(homework: HomeworkView): string {
  if (!homework.dueAt) return 'Hand it in online or bring it to your next class';
  if (homework.status === 'late') return `Past due: ${fmtDateTime(homework.dueAt)} (${fmtRelative(homework.dueAt)})`;
  if (new Date(homework.dueAt) < new Date()) return 'Still open: hand it in online or bring it to the next class';
  return `Due ${fmtDateTime(homework.dueAt)} (${fmtRelative(homework.dueAt)})`;
}

export function HomeworkStatusBadge({ status, submission }: { status: HomeworkStatus; submission?: Submission }) {
  switch (status) {
    case 'reviewed':
      return (
        <Badge tone="green">
          <CheckCircle2 className="size-3" /> Reviewed
        </Badge>
      );
    case 'submitted':
      return doneInClass(submission) ? (
        <Badge tone="green">
          <CheckCircle2 className="size-3" /> Done in class
        </Badge>
      ) : (
        <Badge tone="blue">Handed in</Badge>
      );
    case 'late':
      return (
        <Badge tone="red">
          <Clock className="size-3" /> Past due
        </Badge>
      );
    default:
      return <Badge tone="amber">To do</Badge>;
  }
}

/**
 * Homework summary; links to the student's homework page unless `linked` is false (parents).
 * Parents can open the files of the child's newest assignments right on the card.
 */
export function HomeworkCard({ homework, compact, linked = true }: { homework: HomeworkView; compact?: boolean; linked?: boolean }) {
  const showFiles = !linked && Boolean(homework.attachmentsOpen) && homework.attachments.length > 0;
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold">{homework.title}</p>
          <p className="text-sm text-ink-soft">{homework.courseTitle}</p>
        </div>
        <span className="shrink-0">
          <HomeworkStatusBadge status={homework.status} submission={homework.submission} />
        </span>
      </div>
      {!compact && homework.instructions && <p className="mt-2 line-clamp-2 text-sm text-ink-soft">{homework.instructions}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-ink-muted">
        {!homework.submission ? <span>{homeworkDueText(homework)}</span> : homework.dueAt && <span>Due {fmtDateTime(homework.dueAt)}</span>}
        {homework.attachments.length > 0 && !showFiles && (
          <span className="flex items-center gap-1" title={linked ? undefined : `Files can be opened for the ${PARENT_HOMEWORK_FILES} most recent assignments`}>
            <Paperclip className="size-3" /> {homework.attachments.length}
          </span>
        )}
        {homework.submission && <span>{handedInText(homework.submission)}</span>}
        {typeof homework.submission?.score === 'number' && <span className="font-semibold text-emerald-700">Grade: {homework.submission.score}%</span>}
      </div>
      {showFiles && (
        <div className="mt-3">
          <AttachmentList attachments={homework.attachments} />
        </div>
      )}
    </>
  );
  if (!linked) return <div className="rounded-2xl border border-sand-200 bg-white p-4">{body}</div>;
  return (
    <Link to={`/student/homework/${homework.id}`} className="block rounded-2xl border border-sand-200 bg-white p-4 hover:border-brand-300">
      {body}
    </Link>
  );
}
