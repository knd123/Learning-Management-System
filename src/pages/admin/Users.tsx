import { gradeLabel, gradeRange, gradeText, MAX_AGE, MIN_AGE, PROGRAMS, type StudentProgram } from '../../../shared/grades.ts';
import { Copy, KeyRound, Mail, MailCheck, Pencil, Plus, Search, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { PendingStudentSetup, PublicConfig } from '../../../shared/api.ts';
import { DEFAULT_SUBJECT_HOURS, hoursBySubject } from '../../../shared/hours.ts';
import { missingStudentDetails } from '../../../shared/profile.ts';
import type { AvailabilityWindow, PublicUser, Role } from '../../../shared/types.ts';
import { AvailabilityEditor } from '../../components/Availability.tsx';
import { ParentsEditor, parentsOf, parentsProblem } from '../../components/ParentsEditor.tsx';
import { SubjectHoursEditor, SubjectPicker } from '../../components/SubjectPicker.tsx';
import { TimezoneSelect } from '../../components/TimezoneSelect.tsx';
import { callingCode, PHONE_HINT, PhoneInput } from '../../components/PhoneInput.tsx';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useToast } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { fmtRelative } from '../../lib/format.ts';
import { useApi } from '../../lib/useApi.ts';
import { suggestUsername } from '../Signup.tsx';
import { AssignMentor } from './AssignMentor.tsx';
import { regionField } from '../../../shared/countries.ts';
import { CountrySelect } from '../../components/CountrySelect.tsx';

const ROLE_TABS: Array<{ id: Role; label: string; singular: string }> = [
  { id: 'student', label: 'Students', singular: 'student' },
  { id: 'parent', label: 'Parents', singular: 'parent' },
  { id: 'mentor', label: 'Mentors', singular: 'mentor' },
  { id: 'admin', label: 'Abugida team', singular: 'team member' },
];

export default function AdminUsers() {
  const [role, setRole] = useState<Role>('student');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<PublicUser | 'new' | null>(null);
  const [credentials, setCredentials] = useState<{ username: string; password: string; name: string; setupLinkSentTo?: string[] } | null>(null);
  const [assigning, setAssigning] = useState<PublicUser | null>(null);
  const [linkFor, setLinkFor] = useState<PublicUser | null>(null);
  const { data, error, loading, reload } = useApi<PublicUser[]>(`/api/admin/users?role=${role}`);
  const students = useApi<PublicUser[]>(role === 'parent' ? '/api/admin/users?role=student' : null);
  const studentNames = new Map((students.data || []).map((s) => [s.id, s.displayName]));
  const setups = useApi<PendingStudentSetup[]>(role === 'student' || role === 'parent' ? '/api/admin/student-setups' : null);
  const waitingFor = (parentId: string) => (setups.data || []).filter((s) => s.parent?.id === parentId).map((s) => s.name);
  const toast = useToast();
  const tab = ROLE_TABS.find((t) => t.id === role)!;

  const resetPassword = async (u: PublicUser) => {
    if (!window.confirm(`Reset the password for ${u.displayName}? They will be signed out everywhere.`)) return;
    try {
      const r = await api.post<{ password: string }>(`/api/admin/users/${u.id}/reset-password`);
      setCredentials({ username: u.username, password: r.password, name: u.displayName });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const q = query.trim().toLowerCase();
  const rows = (data || []).filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.username.includes(q) || u.email?.includes(q) || u.phone?.includes(q) || u.parentEmails?.some((e) => e.includes(q)));

  return (
    <>
      <PageHeader
        title="People"
        subtitle="Create logins for students, parents and mentors."
        actions={
          role !== 'admin' && (
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" /> Add {tab.singular}
            </Button>
          )
        }
      />
      <Tabs tabs={ROLE_TABS.map((t) => ({ id: t.id, label: t.label }))} value={role} onChange={setRole} />
      {role === 'admin' && <p className="mb-4 text-sm text-ink-soft">There is one Abugida team account. Its username and password are set on the server, not here.</p>}
      {role === 'student' && setups.data && <PendingSetups list={setups.data} onChange={setups.setData} />}
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
        <Input placeholder="Search by name, username or email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data ? (
        <Loading />
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Username</th>
              {role === 'student' ? (
                <>
                  <th>Program & grade</th>
                  <th>Parent email</th>
                </>
              ) : role === 'parent' ? (
                <>
                  <th>Email & phone</th>
                  <th>Follows</th>
                </>
              ) : (
                <>
                  <th>Email</th>
                  {role === 'mentor' && <th>Subjects</th>}
                </>
              )}
              <th>Status</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="font-medium">
                  {u.displayName}
                  {u.role === 'student' && missingStudentDetails(u).length > 0 && (
                    <span className="mt-1 block" title={`Still needed: ${missingStudentDetails(u).join(', ')}`}>
                      <Badge tone="amber">Profile incomplete</Badge>
                      <span className="mt-0.5 block text-xs font-normal text-ink-muted">Needs {missingStudentDetails(u).join(', ')}</span>
                    </span>
                  )}
                </td>
                <td className="text-ink-soft">@{u.username}</td>
                {role === 'student' ? (
                  <>
                    <td className="whitespace-nowrap">
                      {u.program === 'bright_start' && <Badge tone="blue">Bright Start</Badge>}
                      <span className="block">{gradeText(u.grade)}</span>
                      {u.age ? <span className="block text-xs text-ink-muted">Age {u.age}</span> : null}
                    </td>
                    <td className="text-ink-soft">{u.parentEmails?.join(', ') || <Badge tone="amber">Missing</Badge>}</td>
                  </>
                ) : role === 'parent' ? (
                  <>
                    <td className="text-ink-soft">
                      {u.email}
                      {u.phone && <span className="block text-xs">{u.phone}</span>}
                    </td>
                    <td>
                      {u.linkedStudentIds?.length ? u.linkedStudentIds.map((id) => studentNames.get(id) || 'Former student').join(', ') : !waitingFor(u.id).length && <Badge tone="amber">No student linked</Badge>}
                      {waitingFor(u.id).length > 0 && <span className="block text-xs text-amber-800">Not set up yet: {waitingFor(u.id).join(', ')}</span>}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="text-ink-soft">{u.email}</td>
                    {role === 'mentor' && <td className="text-ink-soft">{u.subjects?.join(', ')}</td>}
                  </>
                )}
                <td>
                  {u.mentorStatus === 'pending' ? (
                    <Badge tone="amber">Application waiting</Badge>
                  ) : u.mentorStatus === 'declined' ? (
                    <Badge tone="red">Declined</Badge>
                  ) : u.active ? (
                    <Badge tone="green">Active</Badge>
                  ) : (
                    <Badge>Deactivated</Badge>
                  )}
                </td>
                <td>
                  <div className="flex justify-end gap-1">
                    {u.role === 'student' && u.active && (
                      <Button size="sm" variant="ghost" onClick={() => setAssigning(u)} aria-label={`Assign a mentor to ${u.displayName}`}>
                        <UserPlus className="size-4" /> Assign mentor
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setEditing(u)} aria-label={`Edit ${u.displayName}`}>
                      <Pencil className="size-4" />
                    </Button>
                    {u.role !== 'admin' && u.active && (
                      <Button size="sm" variant="ghost" onClick={() => setLinkFor(u)} aria-label={`Email a password link to ${u.displayName}`} title="Email a link to choose a password (7 days)">
                        <Mail className="size-4" />
                      </Button>
                    )}
                    {u.role !== 'admin' && (
                      <Button size="sm" variant="ghost" onClick={() => resetPassword(u)} aria-label={`Reset password for ${u.displayName}`}>
                        <KeyRound className="size-4" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-ink-muted">
                  No {tab.label.toLowerCase()} yet.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      )}
      {editing && (
        <UserForm
          role={role}
          user={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(created) => {
            setEditing(null);
            reload();
            if (created) setCredentials(created);
            else toast('Saved.');
          }}
        />
      )}
      <Modal open={Boolean(credentials)} onClose={() => setCredentials(null)} title="Login details">
        {credentials && <CredentialsCard {...credentials} />}
      </Modal>
      <Modal open={Boolean(assigning)} onClose={() => setAssigning(null)} title={assigning ? `Assign a mentor to ${assigning.displayName}` : 'Assign a mentor'}>
        {assigning && <AssignMentor student={assigning} onClose={() => setAssigning(null)} />}
      </Modal>
      <Modal open={Boolean(linkFor)} onClose={() => setLinkFor(null)} title={linkFor ? `Email a password link to ${linkFor.displayName}` : 'Email a password link'}>
        {linkFor && (
          <PasswordLink
            user={linkFor}
            onCancel={() => setLinkFor(null)}
            onSent={(message) => {
              setLinkFor(null);
              toast(message);
            }}
          />
        )}
      </Modal>
    </>
  );
}

/** Students a parent registered who have not opened their set-up link yet, with a way to send a fresh one. */
function PendingSetups({ list, onChange }: { list: PendingStudentSetup[]; onChange(list: PendingStudentSetup[]): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!list.length) return null;

  const resend = async (s: PendingStudentSetup) => {
    if (!window.confirm(`Email a new set-up link for ${s.name} to ${s.email}? The old link will stop working.`)) return;
    setBusy(s.id);
    try {
      onChange(await api.post<PendingStudentSetup[]>(`/api/admin/student-setups/${s.id}/resend`));
      toast(`A new link went to ${s.email}.`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="mb-6">
      <h2 className="font-semibold">Registered by a parent, not set up yet</h2>
      <p className="mt-1 text-sm text-ink-soft">These students get a profile once they open the emailed link and finish the form. The parent can also resend it from their dashboard.</p>
      <ul className="mt-3 flex flex-col gap-2">
        {list.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sand-50 px-3 py-2.5 text-sm">
            <span>
              <span className="block font-medium">{s.name}</span>
              <span className="text-ink-muted">
                Registered by {s.parent ? `${s.parent.name} (${s.parent.email})` : 'a removed parent account'} · link sent to {s.sentToParent ? 'the parent' : s.email} {fmtRelative(s.sentAt)}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {s.expired ? <Badge tone="red">Link expired</Badge> : <Badge tone="amber"><MailCheck className="size-3" /> Link sent</Badge>}
              {s.parent && (
                <Button size="sm" variant="ghost" loading={busy === s.id} onClick={() => void resend(s)}>
                  Resend link
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Confirms, then emails a one-time link to choose a password (7 days) to the address on file. */
function PasswordLink({ user, onCancel, onSent }: { user: PublicUser; onCancel(): void; onSent(message: string): void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const to = user.email || (user.role === 'student' ? (user.parentEmails || []).join(', ') : '');
  const send = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await api.post<{ sentTo: string[] }>(`/api/admin/users/${user.id}/password-link`);
      onSent(`Emailed a password link for ${user.displayName} to ${r.sentTo.join(', ')}. It works for 7 days.`);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-soft">
        We’ll email a one-time link to choose a password{to ? (
          <>
            {' '}to <strong className="text-ink">{to}</strong>
          </>
        ) : null}
        . It works for 7 days, and any earlier link stops working. The current password keeps working until the link is used.
      </p>
      {problem && <ErrorBox message={problem} />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={send} loading={busy}>
          <Mail className="size-4" aria-hidden /> Send link
        </Button>
      </div>
    </div>
  );
}

export function CredentialsCard({ username, password, name, setupLinkSentTo }: { username: string; password: string; name: string; setupLinkSentTo?: string[] }) {
  const toast = useToast();
  const text = `Abugida Education login for ${name}\nWebsite: ${window.location.origin}\nUsername: ${username}\nPassword: ${password}`;
  return (
    <div className="flex flex-col gap-4">
      {setupLinkSentTo?.length ? (
        <p className="rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900">
          We emailed {setupLinkSentTo.join(', ')} a link to choose a password (it works for 7 days). After signing in, {name} is asked to finish the profile. You can also share the details below.
        </p>
      ) : null}
      <p className="text-sm text-ink-soft">Share these details with {name} (or their parent). The password is shown only once.</p>
      <dl className="grid grid-cols-[100px_1fr] gap-2 rounded-xl bg-sand-50 p-4 text-sm">
        <dt className="text-ink-muted">Website</dt>
        <dd className="break-all font-medium">{window.location.origin}</dd>
        <dt className="text-ink-muted">Username</dt>
        <dd className="font-mono font-semibold">{username}</dd>
        <dt className="text-ink-muted">Password</dt>
        <dd className="font-mono font-semibold">{password}</dd>
      </dl>
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard.'));
        }}
      >
        <Copy className="size-4" /> Copy login details
      </Button>
    </div>
  );
}

export function UserForm({ role, user, onClose, onSaved }: { role: Role; user: PublicUser | null; onClose(): void; onSaved(created?: { username: string; password: string; name: string; setupLinkSentTo?: string[] }): void }) {
  const config = useApi<PublicConfig>('/api/auth/config');
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [username, setUsername] = useState(user?.username || '');
  const [email, setEmail] = useState(user?.email || '');
  const [timezone, setTimezone] = useState(user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [password, setPassword] = useState('');
  const [grade, setGrade] = useState(String(user?.grade ?? 5));
  const [program, setProgram] = useState<StudentProgram>(user?.program || 'tutoring');
  const [age, setAge] = useState(user?.age ? String(user.age) : '');
  const [schoolName, setSchoolName] = useState(user?.schoolName || '');
  const [city, setCity] = useState(user?.city || '');
  const [state, setState] = useState(user?.state || '');
  const [country, setCountry] = useState(user?.country || '');
  const [subjectHours, setSubjectHours] = useState<Record<string, number>>(user?.role === 'student' ? hoursBySubject(user.subjects || [], user.subjectHours, user.hoursPerWeek) : {});
  const [notes, setNotes] = useState(user?.notes || '');
  const initialParents = user ? parentsOf(user) : [];
  const [parents, setParents] = useState(initialParents);
  // Report emails of parents the team linked who are not on the student's list.
  const [otherEmails, setOtherEmails] = useState((user?.parentEmails || []).filter((e) => !initialParents.some((p) => p.email === e)).join(', '));
  const [parentsChanged, setParentsChanged] = useState(false);
  const [googleEmail, setGoogleEmail] = useState(user?.googleEmail || '');
  const [subjects, setSubjects] = useState<string[]>(user?.subjects || []);
  const [availability, setAvailability] = useState<AvailabilityWindow[]>(user?.availability || []);
  const [minGrade, setMinGrade] = useState(String(user?.minGrade ?? 3));
  const [maxGrade, setMaxGrade] = useState(String(user?.maxGrade ?? 12));
  const [capacity, setCapacity] = useState(user?.weeklyCapacityHours === undefined ? '' : String(user.weeklyCapacityHours));
  const [phone, setPhone] = useState(user?.phone || '');
  const [alternatePhone, setAlternatePhone] = useState(user?.alternatePhone || '');
  const [cbe, setCbe] = useState(user?.bankAccounts?.cbe || '');
  const [abyssinia, setAbyssinia] = useState(user?.bankAccounts?.abyssinia || '');
  const [academicLevel, setAcademicLevel] = useState(user?.academicLevel || '');
  const [linkedStudentIds, setLinkedStudentIds] = useState<string[]>(user?.linkedStudentIds || []);
  const [studentQuery, setStudentQuery] = useState('');
  const students = useApi<PublicUser[]>(role === 'parent' ? '/api/admin/users?role=student' : null);
  const [queueForPairing, setQueueForPairing] = useState(true);
  // A student who hasn't signed up in time can be added with just a name, grade and email; the rest comes later.
  const [quick, setQuick] = useState(!user && role === 'student');
  const [sendSetupLink, setSendSetupLink] = useState(true);
  const [active, setActive] = useState(user?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Parents are only sent when edited, so older profiles without a parent name still save.
    const sendParents = role === 'student' && parentsChanged;
    const problem = sendParents ? parentsProblem(parents) : null;
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { displayName, username, timezone };
    if (role !== 'admin' && (country || user?.country)) body.country = country;
    if (role !== 'student' || email) body.email = email;
    if (quick) {
      Object.assign(body, { program, grade: Number(grade), ...(age ? { age: Number(age) } : {}), createMatchRequest: false, sendSetupLink: sendSetupLink && Boolean(email) });
    } else if (role === 'student') {
      Object.assign(body, { program, grade: Number(grade), ...(age ? { age: Number(age) } : {}), schoolName, city, state, subjects, availability, notes, googleEmail });
      if (sendParents) Object.assign(body, { parents, parentEmails: otherEmails });
      if (subjects.length) body.subjectHours = Object.fromEntries(subjects.map((s) => [s, subjectHours[s] ?? DEFAULT_SUBJECT_HOURS]));
      if (!user) body.createMatchRequest = queueForPairing;
    }
    if (role === 'mentor') Object.assign(body, { subjects, availability, phone, alternatePhone, bankAccounts: { cbe, abyssinia }, academicLevel, minGrade: Number(minGrade), maxGrade: Number(maxGrade), weeklyCapacityHours: capacity === '' ? 0 : Number(capacity) });
    if (role === 'parent') Object.assign(body, { phone, linkedStudentIds });
    try {
      if (user) {
        await api.patch(`/api/admin/users/${user.id}`, { ...body, active });
        onSaved();
      } else {
        const r = await api.post<{ user: PublicUser; password: string; setupLinkSentTo?: string[] }>('/api/admin/users', { ...body, role, password: password || undefined });
        onSaved({ username: r.user.username, password: r.password, name: r.user.displayName, setupLinkSentTo: r.setupLinkSentTo });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const programSelect = (id: string) => (
    <Select id={id} value={program} onChange={(e) => setProgram(e.target.value as StudentProgram)}>
      {(Object.keys(PROGRAMS) as StudentProgram[]).map((p) => (
        <option key={p} value={p}>
          {PROGRAMS[p].label}
        </option>
      ))}
    </Select>
  );
  const ageInput = (id: string) => <Input id={id} type="number" min={MIN_AGE} max={MAX_AGE} step={1} value={age} onChange={(e) => setAge(e.target.value)} />;

  const gradeSelect = (id: string, value: string, set: (v: string) => void) => (
    <Select id={id} value={value} onChange={(e) => set(e.target.value)}>
      {gradeRange().map((g) => (
        <option key={g} value={g}>
          {gradeLabel(g)}
        </option>
      ))}
    </Select>
  );

  return (
    <Modal open onClose={onClose} title={user ? `Edit ${user.displayName}` : `Add ${role === 'admin' ? 'team member' : role}`} wide>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {!user && role === 'student' && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How much to fill in now">
              {(
                [
                  [true, 'Quick add'],
                  [false, 'Full profile'],
                ] as Array<[boolean, string]>
              ).map(([value, label]) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={quick === value}
                  key={label}
                  onClick={() => setQuick(value)}
                  className={`rounded-full px-3 py-1.5 text-sm font-semibold ${quick === value ? 'bg-brand-700 text-white' : 'bg-sand-100 text-ink-soft hover:bg-sand-200'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {quick && <p className="text-sm text-ink-soft">For a student who hasn't signed up in time: just the name, grade and email now. Fill in the rest later with Edit, or let the student finish it in My profile.</p>}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Full name">
            {(id) => (
              <Input
                id={id}
                required
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (!user && (!username || username === suggestUsername(displayName))) setUsername(suggestUsername(e.target.value));
                }}
              />
            )}
          </Field>
          <Field label="Username" hint={role === 'admin' ? 'Set on the server.' : 'Used to sign in. Letters, numbers, dots or dashes.'}>
            {(id) => <Input id={id} required readOnly={role === 'admin'} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoCapitalize="none" />}
          </Field>
          <Field label={role === 'student' ? 'Student email' : 'Email'} hint={role === 'mentor' ? 'Reminders and pairing emails are sent here.' : undefined}>
            {(id) => <Input id={id} type="email" required={role !== 'student'} value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <Field label="Timezone">{(id) => <TimezoneSelect id={id} value={timezone} onChange={setTimezone} />}</Field>
          {role !== 'admin' && <Field label="Country">{(id) => <CountrySelect id={id} value={country} onChange={setCountry} />}</Field>}
          {!user && (
            <Field label="Password" hint="Leave empty to generate an easy-to-type password.">
              {(id) => <Input id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
            </Field>
          )}
        </div>
        {quick && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Program">{(id) => programSelect(id)}</Field>
              <Field label="Grade">{(id) => gradeSelect(id, grade, setGrade)}</Field>
              <Field label="Age (optional)">{(id) => ageInput(id)}</Field>
            </div>
            <Checkbox
              label="Email a link to choose a password and finish the profile"
              hint={email ? `Sent to ${email}. It works for 7 days.` : 'Add the student email above to send it.'}
              checked={sendSetupLink && Boolean(email)}
              onChange={setSendSetupLink}
            />
          </>
        )}
        {role === 'student' && !quick && (
          <>
            <hr className="border-sand-200" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Program">{(id) => programSelect(id)}</Field>
              <Field label="Age (optional)">{(id) => ageInput(id)}</Field>
              <Field label="Grade">{(id) => gradeSelect(id, grade, setGrade)}</Field>
              <Field label="School name">{(id) => <Input id={id} value={schoolName} onChange={(e) => setSchoolName(e.target.value)} />}</Field>
              <Field label="City">{(id) => <Input id={id} value={city} onChange={(e) => setCity(e.target.value)} />}</Field>
              <Field label={regionField(country).label}>{(id) => <Input id={id} value={state} onChange={(e) => setState(e.target.value)} />}</Field>
            </div>
            <Field label="Subjects for tutoring">{() => <SubjectPicker options={config.data?.subjectOptions || []} value={subjects} onChange={setSubjects} />}</Field>
            <Field label="Hours of tutoring per week, for each subject">
              {() => <SubjectHoursEditor subjects={subjects} value={subjectHours} onChange={setSubjectHours} />}
            </Field>
            <Field label="Weekly availability">{() => <AvailabilityEditor value={availability} onChange={setAvailability} />}</Field>
            <Field label="Additional notes / special needs">{(id) => <Textarea id={id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
            <Field label="Parents or guardians" hint="Each new parent gets an email with a link to create a parent account linked to this student.">
              {() => (
                <ParentsEditor
                  value={parents}
                  onChange={(v) => {
                    setParents(v);
                    setParentsChanged(true);
                  }}
                  allowNone
                />
              )}
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Other emails for monthly reports" hint="Separate several with commas." className="sm:col-span-2">
                {(id) => (
                  <Input
                    id={id}
                    value={otherEmails}
                    onChange={(e) => {
                      setOtherEmails(e.target.value);
                      setParentsChanged(true);
                    }}
                    placeholder="grandparent@example.com"
                  />
                )}
              </Field>
              <Field label="Student's Google account (optional)" hint="Lets the student use “Sign in with Google” with this account." className="sm:col-span-2">
                {(id) => <Input id={id} type="email" value={googleEmail} onChange={(e) => setGoogleEmail(e.target.value)} placeholder="The student's Gmail address" />}
              </Field>
            </div>
            {!user && <Checkbox label="Add to the mentor-pairing queue" hint="Creates a match request with suggested mentors for the subjects above." checked={queueForPairing} onChange={setQueueForPairing} />}
          </>
        )}
        {role === 'parent' && (
          <>
            <Field label="Phone number" hint={PHONE_HINT} className="max-w-sm">
              {(id) => <PhoneInput id={id} value={phone} onChange={setPhone} defaultCode={callingCode(country)} />}
            </Field>
            <hr className="border-sand-200" />
            <div>
              <p className="text-sm font-medium">Students this parent can follow</p>
              <p className="mb-2 text-xs text-ink-muted">The parent's email is added to each student's monthly report recipients.</p>
              <Input placeholder="Search students" value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} className="mb-2" />
              <div className="max-h-48 overflow-y-auto rounded-xl border border-sand-200 p-2">
                {(students.data || [])
                  .filter((s) => linkedStudentIds.includes(s.id) || !studentQuery.trim() || s.displayName.toLowerCase().includes(studentQuery.trim().toLowerCase()))
                  .map((s) => (
                    <label key={s.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-sand-50">
                      <input
                        type="checkbox"
                        checked={linkedStudentIds.includes(s.id)}
                        onChange={() => setLinkedStudentIds(linkedStudentIds.includes(s.id) ? linkedStudentIds.filter((x) => x !== s.id) : [...linkedStudentIds, s.id])}
                        className="size-4 accent-brand-700"
                      />
                      <span className="flex-1">{s.displayName}</span>
                      <span className="text-xs text-ink-muted">{s.grade != null ? `${gradeLabel(s.grade)}` : ''}</span>
                    </label>
                  ))}
                {!students.data?.length && <p className="px-2 py-1.5 text-sm text-ink-muted">No students yet.</p>}
              </div>
            </div>
          </>
        )}
        {role === 'mentor' && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Phone (optional)">{(id) => <Input id={id} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
              <Field label="Alternate phone, for emergencies (optional)">{(id) => <Input id={id} type="tel" value={alternatePhone} onChange={(e) => setAlternatePhone(e.target.value)} />}</Field>
              <Field label="CBE account number (optional)">{(id) => <Input id={id} inputMode="numeric" value={cbe} onChange={(e) => setCbe(e.target.value)} autoComplete="off" />}</Field>
              <Field label="Bank of Abyssinia account number (optional)">{(id) => <Input id={id} inputMode="numeric" value={abyssinia} onChange={(e) => setAbyssinia(e.target.value)} autoComplete="off" />}</Field>
              <Field label="Academic level">
                {(id) => (
                  <>
                    <Input id={id} list="academic-levels" value={academicLevel} onChange={(e) => setAcademicLevel(e.target.value)} placeholder="e.g. Undergraduate" />
                    <datalist id="academic-levels">
                      {(config.data?.academicLevels || []).map((l) => (
                        <option key={l} value={l} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
            </div>
            <hr className="border-sand-200" />
            <Field label="Subjects taught">{() => <SubjectPicker options={config.data?.subjectOptions || []} value={subjects} onChange={setSubjects} />}</Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Lowest grade">{(id) => gradeSelect(id, minGrade, setMinGrade)}</Field>
              <Field label="Highest grade">{(id) => gradeSelect(id, maxGrade, setMaxGrade)}</Field>
              <Field label="Weekly capacity (hours)">{(id) => <Input id={id} type="number" min={0} max={80} step={0.5} value={capacity} onChange={(e) => setCapacity(e.target.value)} />}</Field>
            </div>
            <Field label="Weekly availability">{() => <AvailabilityEditor value={availability} onChange={setAvailability} />}</Field>
          </>
        )}
        {user && role !== 'admin' && <Checkbox label="Account is active" hint="Deactivated accounts cannot sign in." checked={active} onChange={setActive} />}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {user ? 'Save changes' : 'Create login'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
