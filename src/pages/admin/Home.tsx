import clsx from 'clsx';
import { CalendarClock, CheckCircle2, CircleAlert, Play, Video } from 'lucide-react';
import { useState } from 'react';
import type { AdminOverview, AdminTimeChange, AdminUpcomingClass } from '../../../shared/api.ts';
import { Link } from 'react-router';
import { isLive, useNow } from '../../components/Sessions.tsx';
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorBox, Loading, PageHeader, SectionTitle, StatTile, useToast } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { zoneName } from '../../../shared/time.ts';
import { displayTimeZone, fmtDateTime, fmtShortDay, fmtTimeRange, sameLocalDay } from '../../lib/format.ts';
import { useApi } from '../../lib/useApi.ts';
import { useVisibleInterval } from '../../lib/useVisibleInterval.ts';

function startsIn(startAt: string, now: number): string {
  const minutes = Math.round((new Date(startAt).getTime() - now) / 60_000);
  if (minutes <= 0) return 'Starting now';
  if (minutes < 60) return `Starts in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `Starts in ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

function dayLabel(iso: string, now: number): string {
  if (sameLocalDay(iso, new Date(now))) return 'Today';
  if (sameLocalDay(iso, new Date(now + 86_400_000))) return 'Tomorrow';
  return fmtShortDay(iso);
}

/** One class on the dashboard, with a button under it to join the class's meeting. */
function ClassCard({ c, now }: { c: AdminUpcomingClass; now: number }) {
  const cancelled = c.status === 'cancelled';
  const live = isLive(c, now);
  return (
    <div className={clsx('flex flex-col rounded-2xl border bg-white p-4', live ? 'border-sun ring-2 ring-sun/40' : 'border-sand-200', cancelled && 'opacity-70')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-brand-800">
          <CalendarClock className="size-4" aria-hidden />
          {dayLabel(c.startAt, now)} · {fmtTimeRange(c.startAt, c.endAt)}
        </p>
        {cancelled ? <Badge tone="red">Cancelled</Badge> : live ? <Badge tone="green">● Live now</Badge> : c.rescheduled ? <Badge tone="amber">Rescheduled</Badge> : null}
      </div>
      <Link to={`/mentor/sessions/${encodeURIComponent(c.sessionId)}`} className={clsx('mt-2 font-semibold hover:underline', cancelled && 'text-ink-muted line-through')}>
        {c.courseTitle}
      </Link>
      <p className="mt-0.5 text-sm text-ink-soft">Mentor: {c.mentorName}</p>
      <p className="text-sm text-ink-soft">{c.studentNames.length ? `${c.studentNames.length > 1 ? 'Students' : 'Student'}: ${c.studentNames.join(', ')}` : 'No students yet'}</p>
      {!cancelled && <p className="mt-1 text-xs text-ink-muted">{live ? 'In class now' : startsIn(c.startAt, now)}</p>}
      <div className="mt-auto pt-3">
        {cancelled ? (
          <p className="text-sm text-ink-muted">This class is not taking place.</p>
        ) : c.joinUrl ? (
          <a
            href={c.joinUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={clsx(
              'flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition',
              live ? 'bg-sun text-ink shadow-sm hover:brightness-95' : 'border border-sand-300 bg-white text-ink hover:bg-sand-50',
            )}
          >
            <Video className="size-4" aria-hidden /> Join now
          </a>
        ) : (
          <p className="text-sm text-amber-800">No class link yet. Add one on the Classes page.</p>
        )}
      </div>
    </div>
  );
}

/** Every class happening now or in the next 24 hours, so the team can join and watch live classes. */
function NextDayClasses({ classes }: { classes: AdminUpcomingClass[] }) {
  const now = useNow();
  const showing = classes.filter((c) => new Date(c.endAt).getTime() > now);
  const liveCount = showing.filter((c) => isLive(c, now)).length;
  return (
    <section className="mb-8">
      <SectionTitle action={<ButtonLink to="/admin/classes" variant="ghost" size="sm">All classes</ButtonLink>}>Classes in the next 24 hours</SectionTitle>
      <p className="-mt-2 mb-3 text-sm text-ink-soft">
        {showing.length ? `${showing.length} class${showing.length > 1 ? 'es' : ''}${liveCount ? `, ${liveCount} live now` : ''}. ` : ''}
        Times are in your timezone, {zoneName(displayTimeZone())}, as set in your profile. Join buttons light up 15 minutes before class.
      </p>
      {showing.length ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {showing.map((c) => (
            <ClassCard key={c.sessionId} c={c} now={now} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<CalendarClock className="size-6" />} title="No classes in the next 24 hours" />
      )}
    </section>
  );
}

const CHANGE_BADGE = {
  pending: { tone: 'amber', label: 'Waiting for an answer' },
  accepted: { tone: 'green', label: 'Accepted: class moved' },
  declined: { tone: 'red', label: 'Declined: time kept' },
  unanswered: { tone: 'gray', label: 'Not answered: time kept' },
} as const;

/** New class times mentors and families proposed, so the team sees every change. Nothing here needs the team's approval. */
function TimeChanges({ changes }: { changes: AdminTimeChange[] }) {
  const waiting = changes.filter((c) => c.status === 'pending').length;
  return (
    <section className="mb-8">
      <SectionTitle>Class time changes</SectionTitle>
      <p className="-mt-2 mb-3 text-sm text-ink-soft">
        {waiting ? `${waiting} waiting for an answer. ` : ''}New times proposed by mentors and families in the last two weeks. They settle these between them; this is for your information.
      </p>
      {changes.length ? (
        <Card>
          <ul className="divide-y divide-sand-100">
            {changes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-56 flex-1">
                  <Link to={`/mentor/sessions/${encodeURIComponent(c.sessionId)}`} className="font-semibold hover:underline">
                    {c.courseTitle}
                  </Link>
                  <p className="text-sm">
                    <span className="text-ink-soft">{fmtDateTime(c.originalStartAt)}</span> → <span className="font-medium">{fmtDateTime(c.proposedStartAt)}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    Proposed by {c.requesterName}
                    {c.requesterRole === 'mentor' ? ' (mentor)' : ''}, {fmtDateTime(c.createdAt)}
                    {c.note && <> · “{c.note}”</>}
                  </p>
                  {c.status === 'pending' && <p className="text-sm text-ink-soft">Waiting for {c.waitingFor}</p>}
                  {c.decidedAt && (
                    <p className="text-sm text-ink-soft">
                      {c.status === 'accepted' ? 'Accepted' : 'Declined'} by {c.deciderName}, {fmtDateTime(c.decidedAt)}
                      {c.responseNote && <> · “{c.responseNote}”</>}
                    </p>
                  )}
                </div>
                <Badge tone={CHANGE_BADGE[c.status].tone}>{CHANGE_BADGE[c.status].label}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <p className="text-sm text-ink-muted">No new times proposed in the last two weeks.</p>
      )}
    </section>
  );
}

function StatusRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-3 py-3">
      {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-label="Working" /> : <CircleAlert className="mt-0.5 size-5 shrink-0 text-amber-600" aria-label="Needs setup" />}
      <div>
        <p className="font-medium">{label}</p>
        <p className="text-sm text-ink-soft">{detail}</p>
      </div>
    </li>
  );
}

export default function AdminHome() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<AdminOverview>('/api/admin/overview');
  const [running, setRunning] = useState(false);
  // New classes come into the 24-hour window while the page is open (and on screen).
  useVisibleInterval(() => void reload(), 10 * 60_000);
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorBox message={error || 'Could not load overview.'} onRetry={reload} />;
  const { counts, status, approvals } = data;
  const waiting = [
    approvals.mentors && { tab: 'mentors', text: `${approvals.mentors} mentor application${approvals.mentors > 1 ? 's' : ''}` },
    approvals.parents && { tab: 'parents', text: `${approvals.parents} parent request${approvals.parents > 1 ? 's' : ''}` },
    approvals.rewards && { tab: 'rewards', text: `${approvals.rewards} gift card${approvals.rewards > 1 ? 's' : ''} earned` },
  ].filter((x): x is { tab: string; text: string } => Boolean(x));

  const runJobs = async () => {
    setRunning(true);
    try {
      const r = await api.post<{ remindersSent: number; quizzesGenerated: number; reportsSent: number; notes: string[] }>('/api/admin/jobs/run');
      toast(`Done: ${r.remindersSent} reminders, ${r.quizzesGenerated} quizzes, ${r.reportsSent} parent reports sent.`);
      reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <PageHeader title="Overview" subtitle="Abugida Education at a glance." actions={<ButtonLink to="/admin/users" variant="secondary">Add people</ButtonLink>} />
      {counts.openMatchRequests > 0 && (
        <Link to="/admin/matches" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 hover:bg-amber-100">
          <span>
            <span className="block font-semibold text-amber-900">
              {counts.openMatchRequests} student request{counts.openMatchRequests > 1 ? 's are' : ' is'} waiting for a mentor
            </span>
            <span className="text-sm text-amber-800">Suggested mentors are ready — review and approve the pairings.</span>
          </span>
          <span className="font-semibold text-amber-900">Review →</span>
        </Link>
      )}
      {counts.pendingStudentSetups > 0 && (
        <Link to="/admin/users" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sand-200 bg-sand-50 p-4 hover:bg-sand-100">
          <span>
            <span className="block font-semibold">
              {counts.pendingStudentSetups} student{counts.pendingStudentSetups > 1 ? 's' : ''} registered by a parent {counts.pendingStudentSetups > 1 ? 'have' : 'has'} not set up {counts.pendingStudentSetups > 1 ? 'their accounts' : 'their account'}
            </span>
            <span className="text-sm text-ink-soft">They get a profile once they open the emailed link. Resend it or contact the family.</span>
          </span>
          <span className="font-semibold">See them →</span>
        </Link>
      )}
      {waiting.length > 0 && (
        <Link to={`/admin/approvals?tab=${waiting[0].tab}`} className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 hover:bg-sky-100">
          <span>
            <span className="block font-semibold text-sky-900">Waiting for your approval</span>
            <span className="text-sm text-sky-800">{waiting.map((w) => w.text).join(' · ')}</span>
          </span>
          <span className="font-semibold text-sky-900">Review →</span>
        </Link>
      )}
      <NextDayClasses classes={data.nextDayClasses} />
      <TimeChanges changes={data.timeChanges} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="Active students" value={counts.students} />
        <StatTile label="Active mentors" value={counts.mentors} />
        <StatTile label="Active classes" value={counts.classes} />
        <StatTile label="Classes in the next 7 days" value={counts.sessionsThisWeek} />
        <StatTile label="Reports missing (last 7 days)" value={counts.pendingReports} hint="Classes without a mentor report" />
        <StatTile label="Recordings missing" value={counts.pendingRecordings} hint="Still inside the viewing window" />
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card>
          <SectionTitle>Platform setup</SectionTitle>
          <ul className="divide-y divide-sand-100">
            <StatusRow ok={status.emailLive} label="Email delivery" detail={status.emailLive ? 'Reminders and parent reports are emailed via SMTP.' : 'SMTP is not configured: emails are only recorded in the email log. Set SMTP_HOST, SMTP_USER and SMTP_PASS.'} />
            <StatusRow ok={status.aiEnabled} label="AI (quizzes, homework drafts, report writing)" detail={status.aiEnabled ? 'Gemini is connected.' : 'Set GEMINI_PROJECT to enable AI quizzes and homework drafts. Parent reports use a standard template until then.'} />
            <StatusRow ok={status.dataBackend === 'firestore'} label="Database" detail={status.dataBackend === 'firestore' ? 'Firestore (production).' : `Local ${status.dataBackend} storage — fine for testing; use Firestore in production.`} />
          </ul>
        </Card>
        <Card>
          <SectionTitle>Automations</SectionTitle>
          <p className="text-sm text-ink-soft">
            Recording reminders (12h and 24h after class), monthly quizzes, parent reports and curriculum-window emails run automatically every few minutes. You can also run them now.
          </p>
          <Button className="mt-4" variant="secondary" onClick={runJobs} loading={running}>
            <Play className="size-4" /> Run automations now
          </Button>
          {data.lastJobRun ? (
            <div className="mt-4 text-sm">
              <p className="text-ink-soft">Last run: {fmtDateTime(data.lastJobRun.ranAt)}</p>
              {data.lastJobRun.notes.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-800">
                  {data.lastJobRun.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-ink-muted">Automations have not run yet.</p>
          )}
        </Card>
      </div>
    </>
  );
}
