import { useEffect, useState, type FormEvent } from 'react';
import type { MonthlyUsage } from '../../../shared/api.ts';
import type { Settings } from '../../../shared/types.ts';
import { SubjectPicker } from '../../components/SubjectPicker.tsx';
import { TimezoneSelect } from '../../components/TimezoneSelect.tsx';
import { Button, Card, Checkbox, ErrorBox, Field, Input, Loading, PageHeader, Select, useToast } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { fmtDateTime, fromLocalInput, toLocalInput } from '../../lib/format.ts';
import { useApi } from '../../lib/useApi.ts';

export default function AdminSettings() {
  const toast = useToast();
  const { data, error, loading, reload, setData } = useApi<Settings>('/api/admin/settings');
  const usage = useApi<MonthlyUsage>('/api/admin/usage');
  const [form, setForm] = useState<Settings | null>(null);
  const [hours, setHours] = useState('');
  const [override, setOverride] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setForm(data);
    setHours(data.reminderHours.join(', '));
    setOverride(data.curriculumWindowOverrideUntil && new Date(data.curriculumWindowOverrideUntil) > new Date() ? toLocalInput(data.curriculumWindowOverrideUntil) : '');
  }, [data]);

  if (loading && !data) return <Loading />;
  if (error || !form) return <ErrorBox message={error || 'Could not load settings.'} onRetry={reload} />;
  const set = (patch: Partial<Settings>) => setForm({ ...form, ...patch });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSaveError(null);
    try {
      const saved = await api.put<Settings>('/api/admin/settings', {
        ...form,
        reminderHours: hours.split(/[,\s]+/).filter(Boolean).map(Number),
        curriculumWindowOverrideUntil: override ? fromLocalInput(override) : '',
      });
      setData(saved);
      usage.reload();
      toast('Settings saved.');
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" />
      <form onSubmit={save} className="flex max-w-3xl flex-col gap-6">
        {saveError && <ErrorBox message={saveError} />}
        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">Organization</h2>
          <Field label="Name">{(id) => <Input id={id} value={form.organizationName} onChange={(e) => set({ organizationName: e.target.value })} />}</Field>
          <Field label="Abugida email" hint="The company's one email address. Team notifications (sign-ups, subject changes, class ratings, gift cards) go here, replies to the app's emails come here, and students, parents and mentors are told to write to it.">
            {(id) => <Input id={id} type="email" value={form.adminNotificationEmail} onChange={(e) => set({ adminNotificationEmail: e.target.value })} />}
          </Field>
          <Field label="Home timezone" hint="Decides when months and quarters start for quizzes, reports and curricula." className="sm:col-span-2">
            {(id) => <TimezoneSelect id={id} value={form.timezone} onChange={(timezone) => set({ timezone })} />}
          </Field>
        </Card>

        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">Sign-up & mentor pairing</h2>
          <div className="flex flex-col gap-3 sm:col-span-2">
            <Checkbox label="Students can create their own account" hint="Shows “Create a student account” on the sign-in page." checked={form.allowStudentSignup} onChange={(allowStudentSignup) => set({ allowStudentSignup })} />
            <Checkbox label="Mentors can apply online" hint="Applications wait on the Approvals page; mentors can't be paired until approved." checked={form.allowMentorSignup} onChange={(allowMentorSignup) => set({ allowMentorSignup })} />
            <Checkbox label="Parents can create their own account" hint="Parents see a student only after the team approves the request." checked={form.allowParentSignup} onChange={(allowParentSignup) => set({ allowParentSignup })} />
          </div>
          <Field label="Sibling discount (% off per sibling)" hint="Offered on the parent sign-up form.">
            {(id) => <Input id={id} type="number" min={0} max={50} value={form.siblingDiscountPercent} onChange={(e) => set({ siblingDiscountPercent: Number(e.target.value) })} />}
          </Field>
          <Field label="Subjects offered" hint="Shown on the sign-up form and used to match students with mentors. Click to remove, or add new ones." className="sm:col-span-2">
            {() => <SubjectPicker options={[]} value={form.subjectOptions} onChange={(subjectOptions) => set({ subjectOptions })} />}
          </Field>
        </Card>

        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">Recordings</h2>
          <Field label="Days students can rewatch a recording">{(id) => <Input id={id} type="number" min={1} max={60} value={form.recordingAccessDays} onChange={(e) => set({ recordingAccessDays: Number(e.target.value) })} />}</Field>
          <Field label="Reminder emails to mentors (hours after class)" hint="Comma separated, e.g. 12, 24">
            {(id) => <Input id={id} value={hours} onChange={(e) => setHours(e.target.value)} />}
          </Field>
        </Card>

        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">Curriculum window</h2>
          <Field label="Days the window stays open each quarter" hint="Starting on Jan 1, Apr 1, Jul 1 and Oct 1.">
            {(id) => <Input id={id} type="number" min={1} max={90} value={form.curriculumWindowDays} onChange={(e) => set({ curriculumWindowDays: Number(e.target.value) })} />}
          </Field>
          <Field label="Open the window early / keep it open until" hint="Optional. Leave empty to follow the quarterly window.">
            {(id) => <Input id={id} type="datetime-local" value={override} onChange={(e) => setOverride(e.target.value)} />}
          </Field>
        </Card>

        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">Monthly quizzes</h2>
          <Field label="Prepare quizzes on day" hint="Of each month, from that month's homework.">
            {(id) => <Input id={id} type="number" min={1} max={28} value={form.quizGenerationDay} onChange={(e) => set({ quizGenerationDay: Number(e.target.value) })} />}
          </Field>
          <Field label="Questions per quiz" hint="At most 10.">{(id) => <Input id={id} type="number" min={3} max={10} value={form.quizQuestionCount} onChange={(e) => set({ quizQuestionCount: Number(e.target.value) })} />}</Field>
          <Field label="Time limit (minutes)" hint="One webcam-proctored sitting.">
            {(id) => <Input id={id} type="number" min={10} max={60} value={form.quizTimeLimitMinutes} onChange={(e) => set({ quizTimeLimitMinutes: Number(e.target.value) })} />}
          </Field>
          <Field label="Keep webcam photos for (days)" hint="Deleted automatically afterwards.">
            {(id) => <Input id={id} type="number" min={1} max={365} value={form.proctoringRetentionDays} onChange={(e) => set({ proctoringRetentionDays: Number(e.target.value) })} />}
          </Field>
          <Field label="Gift card: score of at least (%)" hint="Four monthly quizzes in a row at this score or higher, in the same class, create a Starbucks gift card request." className="sm:col-span-2">
            {(id) => <Input id={id} type="number" min={50} max={100} value={form.rewardMinScore} onChange={(e) => set({ rewardMinScore: Number(e.target.value) })} className="w-32" />}
          </Field>
          <div className="sm:col-span-2">
            <Checkbox label="Publish quizzes to students automatically" hint="Turn off to let mentors review each quiz before students see it." checked={form.quizAutoPublish} onChange={(quizAutoPublish) => set({ quizAutoPublish })} />
          </div>
        </Card>

        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">Parent reports</h2>
          <Field label="Prepare reports on day" hint="Of each month, for the previous month. Quizzes close then.">
            {(id) => <Input id={id} type="number" min={1} max={28} value={form.reportDay} onChange={(e) => set({ reportDay: Number(e.target.value) })} />}
          </Field>
          <Field label="Delivery">
            {(id) => (
              <Select id={id} value={form.reportDelivery} onChange={(e) => set({ reportDelivery: e.target.value as Settings['reportDelivery'] })}>
                <option value="auto">Email parents automatically</option>
                <option value="review">Wait for the team to review and send</option>
              </Select>
            )}
          </Field>
        </Card>

        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <h2 className="font-semibold">Monthly allowances</h2>
            <p className="mt-1 text-sm text-ink-soft">
              Keep the Google Cloud bill for the portal and website within budget. When one runs out, that feature pauses until the 1st and the team gets a notice; raise it here to turn it back on.
            </p>
          </div>
          <Field
            label="Everything together (CA$ per month)"
            hint="The portal and website, except the website's assistant, which has its own CA$2 limit. Recordings and the portal's AI pause CA$1 before this; pages, classes and homework always keep working."
          >
            {(id) => <Input id={id} type="number" min={2} max={100} step={0.5} value={form.monthlyCapCad} onChange={(e) => set({ monthlyCapCad: Number(e.target.value) })} />}
          </Field>
          <div className="text-sm">
            <p className="font-medium">This month so far</p>
            <p className="mt-1 text-lg font-semibold">{usage.data?.totalCad === undefined ? 'Not measured yet' : `About CA$${usage.data.totalCad.toFixed(2)}`}</p>
            <p className="text-xs text-ink-muted">{usage.data?.capReached ? `Recordings and AI are paused until ${usage.data.resetsOn}.` : "Estimated from Google's usage figures every 30 minutes, rounded up."}</p>
          </div>
          <Field label="Recording playback (GB per month)" hint={`An hour-long class is about 0.8 GB each time it is watched; each GB costs about CA$0.20 (4 GB ≈ five viewings).${usage.data ? ` This month: ${usage.data.videoGb} GB.` : ''}`}>
            {(id) => <Input id={id} type="number" min={0} max={500} step={1} value={form.videoMonthlyGb} onChange={(e) => set({ videoMonthlyGb: Number(e.target.value) })} />}
          </Field>
          <Field label="AI features (CA$ per month)" hint={`Monthly quizzes (made at Google's half-price rate), report wording and homework drafts, estimated at Google's prices.${usage.data ? ` This month: CA$${usage.data.aiCad.toFixed(2)} over ${usage.data.aiRequests} request${usage.data.aiRequests === 1 ? '' : 's'}.` : ''}`}>
            {(id) => <Input id={id} type="number" min={0} max={100} step={0.25} value={form.aiMonthlyLimitCad} onChange={(e) => set({ aiMonthlyLimitCad: Number(e.target.value) })} />}
          </Field>
          {usage.data && <p className="text-xs text-ink-muted sm:col-span-2">All reset on {usage.data.resetsOn} (Google's billing month, Pacific time).</p>}
        </Card>

        <div className="flex items-center gap-4">
          <Button type="submit" size="lg" loading={busy}>
            Save settings
          </Button>
          {data?.updatedAt && data.updatedAt > '1971' && <p className="text-sm text-ink-muted">Last saved {fmtDateTime(data.updatedAt)}</p>}
        </div>
      </form>

      <Card className="mt-8 flex flex-col gap-2">
        <h2 className="font-semibold">Homework data</h2>
        <p className="text-sm text-ink-soft">
          Every homework with its topic, learning goal, difficulty and time, the AI suggestion it started from (if any) and how students did: hand-in rate, on-time rate and average score. No names or contact
          details. Use it to judge homework quality or to train models on it.
        </p>
        <a href="/api/admin/homework-data" download className="self-start rounded-xl bg-sand-100 px-4 py-2 text-sm font-semibold text-ink hover:bg-sand-200">
          Download homework data (JSON)
        </a>
      </Card>
    </>
  );
}
