import { gradeLabel } from '../../../shared/grades.ts';
import { CheckCircle2, ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import type { MentorReportItem } from '../../../shared/api.ts';
import type { MentorReportReview } from '../../../shared/types.ts';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Loading, Notice, PageHeader, Textarea, useToast } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { currentMonth, fmtDateTime, monthLabel, shiftMonth } from '../../lib/format.ts';
import { useApi } from '../../lib/useApi.ts';

const NOTE_MAX = 1000;

export default function MentorReports() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('month');
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? asked : shiftMonth(currentMonth(), -1);
  const setMonth = (m: string) => setParams({ month: m }, { replace: true });
  const { data, error, loading, reload } = useApi<{ month: string; items: MentorReportItem[] }>(`/api/mentor/reports?month=${month}`);
  const items = data?.items || [];

  return (
    <>
      <PageHeader
        title="Monthly reports"
        subtitle="Before each month's progress report goes to a family, check what it says about your class and add a few words of your own. Your note is included in the email to parents, signed with your first name."
      />
      <div className="mb-4 flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
          <ChevronLeft className="size-4" />
        </Button>
        <p className="w-40 text-center font-semibold">{monthLabel(month)}</p>
        <Button variant="secondary" size="sm" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= currentMonth()} aria-label="Next month">
          <ChevronRight className="size-4" />
        </Button>
        {items.length > 0 && <span className="ml-2 text-sm text-ink-soft">{progress(items)}</span>}
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data ? (
        <Loading />
      ) : !items.length ? (
        <EmptyState icon={<FileText className="size-8" />} title={`No reports for ${monthLabel(month)} yet`}>
          Reports are prepared on the first day of the next month. You'll get an email when yours are ready to review.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <ReportCard key={`${item.reportId}-${item.courseId}`} item={item} onSaved={reload} />
          ))}
        </div>
      )}
    </>
  );
}

function progress(items: MentorReportItem[]): string {
  const open = items.filter((i) => i.status !== 'sent');
  if (!open.length) return 'Already sent to families';
  const left = open.filter((i) => !i.review).length;
  return left ? `${left} of ${open.length} still to review` : 'All reviewed. Thank you!';
}

function pct(n: number | undefined, of: number | undefined): string {
  if (!of) return '—';
  return `${n ?? 0} of ${of}`;
}

function ReportCard({ item, onSaved }: { item: MentorReportItem; onSaved(): void }) {
  const toast = useToast();
  const [note, setNote] = useState(item.review?.note || '');
  const [saving, setSaving] = useState(false);
  const sent = item.status === 'sent';
  const c = item.course;
  const e = c.engagement;
  const first = item.studentName.split(' ')[0];

  const save = async () => {
    setSaving(true);
    try {
      await api.post<MentorReportReview>(`/api/mentor/reports/${encodeURIComponent(item.reportId)}/review`, { courseId: item.courseId, note });
      toast('Saved. Thank you!');
      onSaved();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const facts: Array<[string, string]> = [
    ['Classes attended', pct(c.classesAttended, c.classesScheduled)],
    ['Homework done', pct(c.homeworkSubmitted, c.homeworkAssigned)],
    ['Monthly quiz', c.quizScore == null ? 'Not taken' : `${Math.round(c.quizScore)}%`],
  ];
  if (e?.recordingsAvailable) facts.push(['Recordings watched', pct(e.recordingsWatched, e.recordingsAvailable)]);
  if (e?.slidesAvailable) facts.push(['Slides opened', pct(e.slidesOpened, e.slidesAvailable)]);
  if (e?.worksheetsAvailable) facts.push(['Worksheets opened', pct(e.worksheetsOpened, e.worksheetsAvailable)]);

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{item.studentName}</h3>
          <p className="text-sm text-ink-soft">
            {item.courseTitle}
            {item.grade != null ? ` · ${gradeLabel(item.grade)}` : ''}
          </p>
        </div>
        {sent ? (
          <Badge tone="green">Sent to family</Badge>
        ) : item.review ? (
          <Badge tone="green">
            <CheckCircle2 className="mr-1 inline size-3.5" />
            Reviewed {fmtDateTime(item.review.reviewedAt)}
          </Badge>
        ) : (
          <Badge tone="amber">To review</Badge>
        )}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-sand-50 px-3 py-2">
            <dt className="text-xs text-ink-soft">{label}</dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {c.topicsCovered.length > 0 && <p className="mt-3 text-sm text-ink-soft">Topics this month: {c.topicsCovered.join(', ')}</p>}
      <div className="mt-4 space-y-2 text-sm">
        <p className="font-medium">What the report says</p>
        <p className="leading-relaxed">{item.narrative.summary}</p>
        {item.narrative.strengths.length > 0 && <Bullets title="Going well" items={item.narrative.strengths} />}
        {item.narrative.focusAreas.length > 0 && <Bullets title="To work on" items={item.narrative.focusAreas} />}
      </div>
      {sent ? (
        item.review?.note && (
          <Notice tone="blue">
            Your note: <span className="whitespace-pre-line">{item.review.note}</span>
          </Notice>
        )
      ) : (
        <div className="mt-4">
          <Field label="Your note to the family (optional)" hint={`Something specific you noticed this month, and how they can help at home. ${note.length}/${NOTE_MAX}`}>
            {(id) => <Textarea id={id} rows={3} maxLength={NOTE_MAX} value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={`e.g. ${first} worked hard on fractions this month. Ten minutes of times-tables practice at home will help with speed.`} />}
          </Field>
          <div className="mt-3 flex justify-end">
            <Button onClick={save} loading={saving}>
              {item.review ? 'Save changes' : 'Save and mark reviewed'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="text-ink-soft">{title}</p>
      <ul className="ml-5 list-disc">
        {items.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </div>
  );
}
