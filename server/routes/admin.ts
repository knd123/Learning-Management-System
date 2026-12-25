import { recentTimeChanges } from '../services/reschedule.ts';
import { HIGHEST_GRADE, LOWEST_GRADE } from '../../shared/grades.ts';
import { homeworkOnTime } from '../../shared/classes.ts';
import crypto from 'node:crypto';
import { Router } from 'express';
import type { AdminCourseRow, AdminOverview, AgreementDetail, ApprovalCounts, CurriculumRow, HomeworkDataRow, MatchRequestRow, MentorCandidate, MentorDirectoryRow, ParentRequestRow, ReportDetail, ReportRow, RewardRow } from '../../shared/api.ts';
import type { ClassFeedback, Course, EmailLog, Homework, MatchRequest, ParentLinkRequest, ParentReport, RewardRequest, ReportNarrative, Role, ScheduleSlot, Settings, Submission } from '../../shared/types.ts';
import { isValidHm, isValidYmd, monthInZone, ONE_DAY, ymdInZone } from '../../shared/time.ts';
import { generatePassword, hashPassword, requireRole, toAdminUser, type UserRecord } from '../auth.ts';
import { C } from '../db/store.ts';
import type { Deps } from '../deps.ts';
import { isQuarterHours, MIN_SUBJECT_HOURS } from '../../shared/hours.ts';
import { badRequest, h, httpUrl, notFound, num, str } from '../http.ts';
import { usersById } from '../services/access.ts';
import { curriculumVersions } from '../services/curriculum.ts';
import { sendEmail } from '../services/email.ts';
import { runScheduledJobs, type JobResult } from '../services/jobs.ts';
import { agreementFor, agreementHtml, agreementRows, currentDraft, draftAgreement, draftAllAgreements, sendAgreement } from '../services/agreements.ts';
import { approveParentRequest, declineParentRequest, decideMentor, isApprovedMentor, requestMentorCv } from '../services/accounts.ts';
import { decideReward } from '../services/rewards.ts';
import { committedHours } from '../services/matching.ts';
import { classReportDetail, classReportRows, setReportReviewed } from '../services/classReports.ts';
import { approveMatchItem, classMentorChanged, closeMatchRequest, createMatchRequest, declineMatchItem, editApprovedMatchItem, isPairableMentor, loadRequest, openTeamRequest, planSuggestions, requestDetail, type ApproveInput } from '../services/pairing.ts';
import { applyProfile, parseEmail, parseSubjects, parseTimezone } from '../services/profiles.ts';
import { askMentorsToReview, generateParentReport, mentorReviewStatus, renderReportEmail, sendParentReport } from '../services/reports.ts';
import { sendAccountSetupLink, sendPasswordLink } from '../services/passwordReset.ts';
import { recordingState } from '../services/recordings.ts';
import { findClashes, joinUrl, resyncFutureSessions, sessionsBetween } from '../services/schedule.ts';
import { getSettings } from '../services/settings.ts';
import { usageSummary } from '../services/usage.ts';
import { TEAM_SIGN_IN_NOTE } from '../services/teamAccount.ts';
import { connectParents, pendingStudentSetups, resendStudentInviteForTeam } from '../services/invites.ts';
import { clientAgreementById, clientAgreementHtml, clientAgreementRows, createClientAgreementSafely, recordPaperCopy, withdrawClientAgreement, resendClientAgreement } from '../services/clientAgreements.ts';
import { assertUsernameAvailable, normalizeUsername } from './auth.ts';

const email = parseEmail;
const timezone = parseTimezone;

function parseSchedule(value: unknown): ScheduleSlot[] {
  if (!Array.isArray(value)) throw badRequest('Schedule must be a list of weekly class times.');
  return value.slice(0, 14).map((slot) => {
    const weekday = Number((slot as ScheduleSlot).weekday);
    const startTime = String((slot as ScheduleSlot).startTime || '');
    const durationMinutes = Number((slot as ScheduleSlot).durationMinutes);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw badRequest('Each class time needs a day of the week.');
    if (!isValidHm(startTime)) throw badRequest('Class start times must look like 16:30.');
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 300) throw badRequest('Class length must be between 15 and 300 minutes.');
    return { weekday, startTime, durationMinutes };
  });
}

export function adminRoutes(deps: Deps): Router {
  const router = Router();
  router.use(requireRole('admin'));

  const ensureUniqueUsername = (username: string, exceptId?: string) => assertUsernameAvailable(deps.store, username, exceptId);

  async function approvalCounts(): Promise<ApprovalCounts> {
    const [mentors, parents, rewards] = await Promise.all([
      deps.store.find<UserRecord>(C.users, { role: 'mentor', mentorStatus: 'pending' }),
      deps.store.find<ParentLinkRequest>(C.parentRequests, { status: 'pending' }),
      deps.store.find<RewardRequest>(C.rewards, { status: 'pending' }),
    ]);
    return { mentors: mentors.length, parents: parents.length, rewards: rewards.length };
  }

  /** Validates students chosen for a parent and adds the parent's email to their report recipients. */
  async function linkStudents(parent: Pick<UserRecord, 'email'>, ids: unknown): Promise<string[]> {
    const list = Array.isArray(ids) ? [...new Set(ids.map(String))] : [];
    const students = await usersById(deps, list);
    for (const id of list) {
      const student = students.get(id);
      if (student?.role !== 'student') throw badRequest('One of the selected students could not be found.');
      if (parent.email && !student.parentEmails?.includes(parent.email)) await deps.store.patch<UserRecord>(C.users, id, { parentEmails: [...(student.parentEmails || []), parent.email] });
    }
    return list;
  }

  router.get(
    '/overview',
    h(async (_req, res) => {
      const now = deps.now();
      const settings = await getSettings(deps.store);
      const [users, courses, lastRun, openRequests, approvals, setups] = await Promise.all([
        deps.store.find<UserRecord>(C.users, { active: true }),
        deps.store.find<Course>(C.courses, { active: true }),
        deps.store.get<{ id: string; result: JobResult }>(C.meta, 'last_job_run'),
        deps.store.find<MatchRequest>(C.matchRequests, { status: 'open' }),
        approvalCounts(),
        pendingStudentSetups(deps),
      ]);
      const courseById = new Map(courses.map((c) => [c.id, c]));
      // Only the classes the overview counts: the past week (or the recording window, if longer) and the coming week.
      const lookBack = Math.max(7, settings.recordingAccessDays) + 1;
      const windowed = await sessionsBetween(deps, new Date(now.getTime() - lookBack * ONE_DAY), new Date(now.getTime() + 7 * ONE_DAY + ONE_DAY));
      const sessionLists = [windowed.filter((s) => courseById.has(s.courseId))];
      const weekAgo = now.getTime() - 7 * ONE_DAY;
      const weekAhead = now.getTime() + 7 * ONE_DAY;
      let sessionsThisWeek = 0;
      let pendingReports = 0;
      let pendingRecordings = 0;
      for (const s of sessionLists.flat()) {
        const start = new Date(s.startAt).getTime();
        const end = new Date(s.endAt).getTime();
        if (s.status === 'cancelled') continue;
        if (start >= now.getTime() && start < weekAhead) sessionsThisWeek++;
        if (end <= now.getTime() && end > weekAgo) {
          if (!s.report) pendingReports++;
          if (courseById.get(s.courseId)?.requiresRecording && recordingState(s, now) === 'none' && !s.noVideo && end > now.getTime() - settings.recordingAccessDays * ONE_DAY) pendingRecordings++;
        }
      }
      // Classes going on now or starting within a day, for the team to join from the dashboard.
      const dayAhead = now.getTime() + ONE_DAY;
      const nextDay = sessionLists
        .flat()
        .filter((s) => new Date(s.endAt).getTime() > now.getTime() && new Date(s.startAt).getTime() < dayAhead && courseById.has(s.courseId))
        .sort((a, b) => a.startAt.localeCompare(b.startAt));
      const people = await usersById(deps, [...new Set(nextDay.flatMap((s) => [courseById.get(s.courseId)!.mentorId, ...courseById.get(s.courseId)!.studentIds]))]);
      const overview: AdminOverview = {
        timeChanges: await recentTimeChanges(deps, courseById, new Map(users.map((u) => [u.id, u]))),
        nextDayClasses: nextDay.map((s) => {
          const course = courseById.get(s.courseId)!;
          return {
            sessionId: s.id,
            courseId: course.id,
            courseTitle: course.title,
            subject: course.subject,
            mentorName: people.get(course.mentorId)?.displayName || 'No mentor',
            studentNames: course.studentIds.map((id) => people.get(id)?.displayName).filter((n): n is string => Boolean(n)),
            startAt: s.startAt,
            endAt: s.endAt,
            status: s.status,
            rescheduled: s.startAt !== s.originalStartAt,
            joinUrl: joinUrl(s, course),
          };
        }),
        counts: {
          students: users.filter((u) => u.role === 'student').length,
          mentors: users.filter((u) => u.role === 'mentor').length,
          classes: courses.length,
          sessionsThisWeek,
          pendingReports,
          pendingRecordings,
          openMatchRequests: openRequests.length,
          pendingStudentSetups: setups.length,
        },
        approvals,
        status: { aiEnabled: deps.ai.enabled, emailLive: deps.mailer.live, dataBackend: deps.dataBackend, appUrl: deps.appUrl },
        lastJobRun: lastRun ? { ranAt: lastRun.result.ranAt, notes: lastRun.result.notes } : undefined,
      };
      res.json(overview);
    }),
  );

  // Students a parent registered who have not opened their set-up link yet.
  router.get(
    '/student-setups',
    h(async (_req, res) => {
      res.json(await pendingStudentSetups(deps));
    }),
  );

  // A fresh link for one of them; the old link stops working.
  router.post(
    '/student-setups/:id/resend',
    h(async (req, res) => {
      await resendStudentInviteForTeam(deps, req.params.id);
      res.json(await pendingStudentSetups(deps));
    }),
  );

  router.get(
    '/users',
    h(async (req, res) => {
      const role = req.query.role as Role | undefined;
      const users = await deps.store.find<UserRecord>(C.users, role ? { role } : {});
      res.json(users.map(toAdminUser).sort((a, b) => a.displayName.localeCompare(b.displayName)));
    }),
  );

  router.post(
    '/users',
    h(async (req, res) => {
      const body = req.body || {};
      const role = body.role as Role;
      if (role === 'admin') throw badRequest('There is only one Abugida team account. Its sign-in is set on the server.');
      if (!['student', 'parent', 'mentor'].includes(role)) throw badRequest('Choose a role: student, parent or mentor.');
      const username = normalizeUsername(str(body.username, 'Username', { required: true, max: 40 }));
      await ensureUniqueUsername(username);
      const password = str(body.password, 'Password', { max: 200 }) || generatePassword();
      if (password.length < 6) throw badRequest('Passwords need at least 6 characters.');
      const settings = await getSettings(deps.store);
      const user: UserRecord = {
        id: crypto.randomUUID(),
        username,
        role,
        displayName: '',
        timezone: settings.timezone,
        active: true,
        mustChangePassword: body.mustChangePassword === true,
        createdAt: deps.now().toISOString(),
        passwordHash: await hashPassword(password),
        tokenVersion: 1,
      };
      // Defaults make required fields (name, and email for staff) fail validation when missing.
      applyProfile(user, { displayName: '', ...(role === 'student' ? {} : { email: '' }), ...body }, role, { timezone: settings.timezone, admin: true });
      if (role === 'student' && user.grade === undefined) throw badRequest('Grade is required for students.');
      if (role === 'parent') user.linkedStudentIds = await linkStudents(user, body.linkedStudentIds);
      await deps.store.put(C.users, user);
      if (user.parents?.length) await connectParents(deps, user);
      // Students added by the team with subjects join the pairing queue like self-sign-ups.
      if (role === 'student' && user.subjects?.length && body.createMatchRequest !== false) {
        await createMatchRequest(deps, user, { kind: 'new_student', subjects: user.subjects });
      }
      // A quick-added student can get a link to choose their own password and finish their profile.
      const setupLinkSentTo = role === 'student' && body.sendSetupLink === true ? await sendAccountSetupLink(deps, user) : [];
      res.status(201).json({ user: toAdminUser(user), password, setupLinkSentTo });
    }),
  );

  router.patch(
    '/users/:id',
    h(async (req, res) => {
      const user = await deps.store.get<UserRecord>(C.users, req.params.id);
      if (!user) throw notFound('User');
      const body = req.body || {};
      const settings = await getSettings(deps.store);
      const changes: Partial<UserRecord> = {};
      if (user.role === 'admin') {
        if (body.username !== undefined && normalizeUsername(String(body.username)) !== user.username) throw badRequest(TEAM_SIGN_IN_NOTE);
        if (body.active === false) throw badRequest('The Abugida team account cannot be turned off.');
      }
      if (body.username !== undefined) {
        changes.username = normalizeUsername(str(body.username, 'Username', { required: true, max: 40 }));
        await ensureUniqueUsername(changes.username, user.id);
      }
      applyProfile(changes, body, user.role, { timezone: settings.timezone, admin: true, current: user });
      if (user.role === 'mentor') {
        const minGrade = changes.minGrade ?? user.minGrade;
        const maxGrade = changes.maxGrade ?? user.maxGrade;
        if (minGrade !== undefined && maxGrade !== undefined && minGrade > maxGrade) throw badRequest('The lowest grade must not be above the highest grade.');
      }
      if (user.role === 'parent' && body.linkedStudentIds !== undefined) changes.linkedStudentIds = await linkStudents({ email: changes.email ?? user.email }, body.linkedStudentIds);
      if (body.active !== undefined) {
        if (user.id === req.user!.id && body.active === false) throw badRequest('You cannot deactivate your own account.');
        changes.active = Boolean(body.active);
        if (!changes.active) changes.tokenVersion = user.tokenVersion + 1; // signs the user out everywhere
      }
      const updated = await deps.store.patch<UserRecord>(C.users, user.id, changes);
      if (changes.parents) await connectParents(deps, updated!, (user.parents || []).map((p) => p.email));
      res.json(toAdminUser(updated!));
    }),
  );

  router.post(
    '/users/:id/reset-password',
    h(async (req, res) => {
      const user = await deps.store.get<UserRecord>(C.users, req.params.id);
      if (!user) throw notFound('User');
      if (user.role === 'admin') throw badRequest(TEAM_SIGN_IN_NOTE);
      const password = str(req.body?.password, 'Password', { max: 200 }) || generatePassword();
      if (password.length < 6) throw badRequest('Passwords need at least 6 characters.');
      await deps.store.patch<UserRecord>(C.users, user.id, { passwordHash: await hashPassword(password), tokenVersion: user.tokenVersion + 1 });
      res.json({ password });
    }),
  );

  // Emails a one-time link to choose a password, valid 7 days; any earlier link stops working.
  router.post(
    '/users/:id/password-link',
    h(async (req, res) => {
      const user = await deps.store.get<UserRecord>(C.users, req.params.id);
      if (!user) throw notFound('User');
      if (user.role === 'admin') throw badRequest(TEAM_SIGN_IN_NOTE);
      if (!user.active) throw badRequest(`${user.displayName}’s account is turned off. Turn it on first.`);
      const sentTo = await sendPasswordLink(deps, user);
      if (!sentTo.length) throw badRequest(`${user.displayName} has no email address on file${user.role === 'student' ? ', and no parent email either' : ''}. Add one first.`);
      res.json({ sentTo });
    }),
  );

  async function courseInput(body: Record<string, unknown>, existing?: Course): Promise<Partial<Course>> {
    const settings = await getSettings(deps.store);
    const out: Partial<Course> = {};
    if (!existing || body.title !== undefined) out.title = str(body.title, 'Class name', { required: true, max: 120 });
    if (!existing || body.subject !== undefined) out.subject = str(body.subject, 'Subject', { required: true, max: 80 });
    if (!existing || body.gradeLevel !== undefined) out.gradeLevel = num(body.gradeLevel, 'Grade', { min: LOWEST_GRADE, max: HIGHEST_GRADE, required: true });
    // Every class at Abugida is 1-on-1.
    out.type = 'one_on_one';
    if (!existing || body.mentorId !== undefined) {
      const mentor = await deps.store.get<UserRecord>(C.users, String(body.mentorId || ''));
      if (!mentor || mentor.role !== 'mentor') throw badRequest('Choose a mentor for this class.');
      if (mentor.id !== existing?.mentorId && !isApprovedMentor(mentor)) throw badRequest(`${mentor.displayName} is not an approved, active mentor yet. Approve their application first.`);
      out.mentorId = mentor.id;
    }
    if (!existing || body.studentIds !== undefined) {
      const ids = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.map(String))] : [];
      const students = await usersById(deps, ids);
      for (const id of ids) if (students.get(id)?.role !== 'student') throw badRequest('One of the selected students could not be found.');
      out.studentIds = ids;
    }
    if (!existing || body.schedule !== undefined) out.schedule = parseSchedule(body.schedule ?? []);
    if (!existing || body.timezone !== undefined) out.timezone = timezone(body.timezone, settings.timezone);
    if (!existing || body.meetingUrl !== undefined) out.meetingUrl = httpUrl(body.meetingUrl, 'Class link');
    if (body.meetingNotes !== undefined) out.meetingNotes = str(body.meetingNotes, 'Notes', { max: 1000 }) || undefined;
    if (!existing || body.startDate !== undefined) {
      const startDate = str(body.startDate, 'Start date') || monthInZone(deps.now(), settings.timezone) + '-01';
      if (!isValidYmd(startDate)) throw badRequest('Start date must be a valid date.');
      out.startDate = startDate;
    }
    if (body.endDate !== undefined) {
      const endDate = str(body.endDate, 'End date');
      if (endDate && !isValidYmd(endDate)) throw badRequest('End date must be a valid date.');
      out.endDate = endDate || undefined;
    }
    if (body.requiresRecording !== undefined) out.requiresRecording = Boolean(body.requiresRecording);
    if (body.active !== undefined) out.active = Boolean(body.active);

    const studentIds = out.studentIds ?? existing?.studentIds ?? [];
    if (studentIds.length !== 1) throw badRequest('Every class is 1-on-1: choose exactly one student.');
    const start = out.startDate ?? existing?.startDate;
    const end = out.endDate === undefined && 'endDate' in out ? undefined : (out.endDate ?? existing?.endDate);
    if (start && end && end < start) throw badRequest('End date must be after the start date.');
    return out;
  }

  router.get(
    '/courses',
    h(async (_req, res) => {
      const courses = await deps.store.find<Course>(C.courses);
      const people = await usersById(deps, courses.flatMap((c) => [c.mentorId, ...c.studentIds]));
      const rows: AdminCourseRow[] = courses
        .sort((a, b) => Number(b.active) - Number(a.active) || a.title.localeCompare(b.title))
        .map((course) => ({
          course,
          mentorName: people.get(course.mentorId)?.displayName || '—',
          studentNames: course.studentIds.map((id) => people.get(id)?.displayName || 'Unknown'),
        }));
      res.json(rows);
    }),
  );

  router.post(
    '/courses',
    h(async (req, res) => {
      const input = await courseInput(req.body || {});
      const now = deps.now().toISOString();
      const course: Course = {
        ...(input as Course),
        id: crypto.randomUUID().slice(0, 12),
        requiresRecording: input.requiresRecording ?? true,
        active: input.active ?? true,
        createdAt: now,
        updatedAt: now,
      };
      await deps.store.put(C.courses, course);
      await resyncFutureSessions(deps, course);
      await createClientAgreementSafely(deps, course);
      res.status(201).json(course);
    }),
  );

  router.patch(
    '/courses/:id',
    h(async (req, res) => {
      const existing = await deps.store.get<Course>(C.courses, req.params.id);
      if (!existing) throw notFound('Class');
      const input = await courseInput(req.body || {}, existing);
      const updated = (await deps.store.patch<Course>(C.courses, existing.id, { ...input, updatedAt: deps.now().toISOString() }))!;
      await resyncFutureSessions(deps, updated);
      await classMentorChanged(deps, existing, updated);
      res.json(updated);
    }),
  );

  router.get(
    '/curricula',
    h(async (_req, res) => {
      const courses = (await deps.store.find<Course>(C.courses)).filter((c) => c.active);
      const people = await usersById(deps, courses.map((c) => c.mentorId));
      const rows: CurriculumRow[] = await Promise.all(
        courses.map(async (course) => {
          const versions = await curriculumVersions(deps, course.id);
          return { course, mentorName: people.get(course.mentorId)?.displayName || '—', current: versions[0] || null, versionCount: versions.length };
        }),
      );
      res.json(rows.sort((a, b) => a.course.title.localeCompare(b.course.title)));
    }),
  );

  router.get(
    '/reports',
    h(async (req, res) => {
      const settings = await getSettings(deps.store);
      const month = str(req.query.month, 'Month') || monthInZone(deps.now(), settings.timezone);
      const reports = await deps.store.find<ParentReport>(C.reports, { month });
      const people = await usersById(deps, reports.map((r) => r.studentId));
      const rows: ReportRow[] = reports
        .map((report) => ({ report, studentName: people.get(report.studentId)?.displayName || 'Former student', grade: people.get(report.studentId)?.grade, mentorReviews: mentorReviewStatus(report) }))
        .sort((a, b) => a.studentName.localeCompare(b.studentName));
      res.json(rows);
    }),
  );

  router.post(
    '/reports/generate',
    h(async (req, res) => {
      const settings = await getSettings(deps.store);
      const month = str(req.body?.month, 'Month', { required: true });
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('Month must look like 2026-10.');
      const students = req.body?.studentId
        ? [await deps.store.get<UserRecord>(C.users, String(req.body.studentId))].filter((s): s is UserRecord => Boolean(s))
        : await deps.store.find<UserRecord>(C.users, { role: 'student', active: true });
      let generated = 0;
      let skipped = 0;
      for (const student of students) {
        const existing = await deps.store.get<ParentReport>(C.reports, `${student.id}__${month}`);
        if (existing?.status === 'sent' && !req.body?.studentId) continue; // never silently replace a report parents already received
        const report = await generateParentReport(deps, student, month, settings);
        if (report.status === 'skipped') skipped++;
        else generated++;
      }
      await askMentorsToReview(deps, month, settings);
      res.json({ generated, skipped });
    }),
  );

  router.get(
    '/reports/:id',
    h(async (req, res) => {
      const report = await deps.store.get<ParentReport>(C.reports, req.params.id);
      if (!report) throw notFound('Report');
      const student = await deps.store.get<UserRecord>(C.users, report.studentId);
      if (!student) throw notFound('Student');
      const email = renderReportEmail(report, student, await getSettings(deps.store));
      const detail: ReportDetail = { report, student: toAdminUser(student), email: { subject: email.subject, html: email.html }, mentorReviews: mentorReviewStatus(report) };
      res.json(detail);
    }),
  );

  router.patch(
    '/reports/:id',
    h(async (req, res) => {
      const report = await deps.store.get<ParentReport>(C.reports, req.params.id);
      if (!report) throw notFound('Report');
      const n = req.body?.narrative as Partial<ReportNarrative> | undefined;
      if (!n) throw badRequest('Nothing to update.');
      const list = (v: unknown, field: string) => (Array.isArray(v) ? v.map((x) => str(x, field, { max: 600 })).filter(Boolean).slice(0, 6) : undefined);
      const narrative: ReportNarrative = {
        summary: n.summary !== undefined ? str(n.summary, 'Summary', { required: true, max: 3000 }) : report.narrative.summary,
        strengths: list(n.strengths, 'Strength') ?? report.narrative.strengths,
        focusAreas: list(n.focusAreas, 'Focus area') ?? report.narrative.focusAreas,
        recommendations: list(n.recommendations, 'Recommendation') ?? report.narrative.recommendations,
      };
      res.json(await deps.store.patch<ParentReport>(C.reports, report.id, { narrative, updatedAt: deps.now().toISOString() }));
    }),
  );

  router.post(
    '/reports/:id/send',
    h(async (req, res) => {
      const report = await deps.store.get<ParentReport>(C.reports, req.params.id);
      if (!report) throw notFound('Report');
      if (report.status === 'skipped') throw badRequest('This report has no activity to share.');
      res.json(await sendParentReport(deps, report, await getSettings(deps.store)));
    }),
  );

  // --- Mentor pairing -------------------------------------------------------

  router.get(
    '/matches',
    h(async (req, res) => {
      const status = req.query.status === 'closed' ? 'closed' : 'open';
      const requests = (await deps.store.find<MatchRequest>(C.matchRequests, { status })).sort((a, b) => (status === 'open' ? a.createdAt.localeCompare(b.createdAt) : b.updatedAt.localeCompare(a.updatedAt)));
      const [students, mentors, courses] = await Promise.all([
        usersById(deps, requests.map((r) => r.studentId)),
        deps.store.find<UserRecord>(C.users, { role: 'mentor' }),
        status === 'open' ? deps.store.find<Course>(C.courses, { active: true }) : Promise.resolve([]),
      ]);
      const mentorName = new Map(mentors.map((m) => [m.id, m.displayName]));
      const pairable = new Set(mentors.filter(isPairableMentor).map((m) => m.id));
      const now = deps.now();
      const rows: MatchRequestRow[] = requests.slice(0, 200).map((request) => {
        const student = students.get(request.studentId);
        // Open requests show today's best pick; decided subjects show the approved mentor.
        const plan = student && status === 'open' ? planSuggestions(student, request.items.filter((i) => i.status === 'pending'), mentors.filter(isApprovedMentor), courses, now) : new Map();
        const mentorNames: Record<string, string> = {};
        const requestedNames: Record<string, string> = {};
        const teamPickNames: Record<string, string> = {};
        for (const i of request.items) {
          const pick = i.status === 'pending' && i.teamMentorId && pairable.has(i.teamMentorId) ? i.teamMentorId : undefined;
          if (pick) teamPickNames[i.id] = mentorName.get(pick)!;
          const id = i.mentorId || pick || plan.get(i.id)?.find((c: MentorCandidate) => c.fit !== 'unavailable')?.mentorId;
          const name = id ? mentorName.get(id) : undefined;
          if (name) mentorNames[i.id] = name;
          const asked = i.requestedMentorId ? mentorName.get(i.requestedMentorId) : undefined;
          if (asked) requestedNames[i.id] = asked;
        }
        return {
          request,
          student: { id: request.studentId, displayName: student?.displayName || 'Former student', grade: student?.grade, schoolName: student?.schoolName, city: student?.city, state: student?.state, country: student?.country },
          mentorNames,
          requestedNames,
          teamPickNames,
        };
      });
      res.json(rows);
    }),
  );

  // The team pairs a student by hand, whether or not they asked: the pairing screen opens for `subject`,
  // with `mentorId` (any signed-up mentor) preselected when the team already has one in mind.
  router.post(
    '/students/:id/match',
    h(async (req, res) => {
      const student = await deps.store.get<UserRecord>(C.users, req.params.id);
      if (!student || student.role !== 'student') throw notFound('Student');
      if (!student.active) throw badRequest(`${student.displayName}'s account is deactivated. Reactivate it first.`);
      const subject = str(req.body?.subject, 'Subject', { required: true, max: 60 });
      const request = await openTeamRequest(deps, student, subject, str(req.body?.mentorId, 'Mentor') || undefined);
      res.status(201).json({ id: request.id });
    }),
  );

  router.get(
    '/matches/:id',
    h(async (req, res) => {
      res.json(await requestDetail(deps, await loadRequest(deps, req.params.id)));
    }),
  );

  const quarterHours = (value: unknown) => {
    const hours = num(value, 'Hours per week', { min: MIN_SUBJECT_HOURS, max: 30, required: true })!;
    if (!isQuarterHours(hours)) throw badRequest('Hours per week must be in quarter hours, such as 0.75, 1 or 1.25.');
    return hours;
  };

  const pairingInput = (body: Record<string, unknown> = {}): ApproveInput => {
    const startDate = str(body.startDate, 'First class date');
    if (startDate && !isValidYmd(startDate)) throw badRequest('First class date must be a valid date.');
    return {
      mentorId: str(body.mentorId, 'Mentor', { required: true }),
      hoursPerWeek: quarterHours(body.hoursPerWeek),
      schedule: parseSchedule(body.schedule ?? []),
      meetingUrl: httpUrl(body.meetingUrl, 'Class link'),
      startDate: startDate || undefined,
    };
  };

  router.post(
    '/matches/:id/items/:itemId/approve',
    h(async (req, res) => {
      const request = await loadRequest(deps, req.params.id);
      await approveMatchItem(deps, req.user!, request, req.params.itemId, pairingInput(req.body));
      res.json(await requestDetail(deps, await loadRequest(deps, request.id)));
    }),
  );

  // Every class report mentors submit, for quality control: the list, then each report in full.
  router.get(
    '/class-reports',
    h(async (req, res) => {
      const days = Number(req.query.days ?? 30);
      res.json(
        await classReportRows(deps, {
          since: days > 0 ? new Date(deps.now().getTime() - days * ONE_DAY) : undefined,
          mentorId: typeof req.query.mentorId === 'string' && req.query.mentorId ? req.query.mentorId : undefined,
          unreviewedOnly: req.query.reviewed === 'no',
        }),
      );
    }),
  );

  router.get(
    '/class-reports/:id',
    h(async (req, res) => {
      res.json(await classReportDetail(deps, req.params.id));
    }),
  );

  router.put(
    '/class-reports/:id/review',
    h(async (req, res) => {
      await setReportReviewed(deps, req.user!, req.params.id, req.body?.reviewed === true);
      res.json(await classReportDetail(deps, req.params.id));
    }),
  );

  // Mentors' contractor agreements: drafts for the team to review, who has signed, who is waiting, and sending one (again).
  const agreementMentor = async (id: string) => {
    const mentor = await deps.store.get<UserRecord>(C.users, id);
    if (!mentor || mentor.role !== 'mentor') throw notFound('Mentor');
    return mentor;
  };
  router.get(
    '/agreements',
    h(async (_req, res) => {
      res.json(await agreementRows(deps));
    }),
  );
  // Drafts an agreement for every approved mentor who has none; nobody is emailed until the team sends each one.
  router.post(
    '/agreements/draft-all',
    h(async (req, res) => {
      const drafted = await draftAllAgreements(deps, { effectiveDate: req.body?.effectiveDate });
      res.json({ drafted: drafted.length, rows: await agreementRows(deps) });
    }),
  );
  router.get(
    '/agreements/:mentorId',
    h(async (req, res) => {
      const mentor = await agreementMentor(req.params.mentorId);
      const detail: AgreementDetail = { mentor: toAdminUser(mentor), agreement: await currentDraft(deps, mentor, await agreementFor(deps, mentor.id)) };
      res.json(detail);
    }),
  );
  router.get(
    '/agreements/:mentorId/document',
    h(async (req, res) => {
      const mentor = await agreementMentor(req.params.mentorId);
      const agreement = await currentDraft(deps, mentor, await agreementFor(deps, mentor.id));
      if (!agreement) throw notFound('Agreement');
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(agreementHtml(agreement));
    }),
  );
  router.post(
    '/agreements/:mentorId/draft',
    h(async (req, res) => {
      res.json(await draftAgreement(deps, await agreementMentor(req.params.mentorId), { effectiveDate: req.body?.effectiveDate }));
    }),
  );
  router.post(
    '/agreements/:mentorId/send',
    h(async (req, res) => {
      res.json(await sendAgreement(deps, await agreementMentor(req.params.mentorId), { effectiveDate: req.body?.effectiveDate }));
    }),
  );

  // Families' Client Service Agreements (one per class approved since they were introduced).
  router.get(
    '/client-agreements',
    h(async (_req, res) => {
      res.json(await clientAgreementRows(deps));
    }),
  );
  router.get(
    '/client-agreements/:id/document',
    h(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(clientAgreementHtml(await clientAgreementById(deps, req.params.id)));
    }),
  );
  router.post(
    '/client-agreements/:id/send',
    h(async (req, res) => {
      // Optionally with the classes already paid for (null removes them).
      res.json(await resendClientAgreement(deps, req.params.id, req.body && 'prepaid' in req.body ? { prepaid: req.body.prepaid } : undefined));
    }),
  );
  // Taken back unsigned (sent in error); nobody is emailed.
  router.post(
    '/client-agreements/:id/withdraw',
    h(async (req, res) => {
      res.json(await withdrawClientAgreement(deps, req.params.id, req.user!));
    }),
  );
  // The family signed a printed copy and sent it in.
  router.post(
    '/client-agreements/:id/paper',
    h(async (req, res) => {
      res.json(await recordPaperCopy(deps, req.params.id, req.user!, { signedDate: req.body?.signedDate }));
    }),
  );

  // Warns the team, while they set class times, about other classes at the same time for the mentor or student.
  router.post(
    '/clashes',
    h(async (req, res) => {
      const body = req.body || {};
      const tz = timezone(body.timezone, (await getSettings(deps.store)).timezone);
      const date = (value: unknown) => (typeof value === 'string' && isValidYmd(value) ? value : undefined);
      const clashes = await findClashes(deps, {
        mentorId: typeof body.mentorId === 'string' ? body.mentorId : '',
        studentIds: Array.isArray(body.studentIds) ? body.studentIds.map(String) : [],
        schedule: parseSchedule(body.schedule ?? []),
        timezone: tz,
        startDate: date(body.startDate) || ymdInZone(deps.now(), tz),
        endDate: date(body.endDate),
        ignoreCourseId: typeof body.ignoreCourseId === 'string' ? body.ignoreCourseId : undefined,
      });
      res.json({ clashes });
    }),
  );

  // Corrects an approved pairing (a wrong mentor, hours or class times).
  router.patch(
    '/matches/:id/items/:itemId',
    h(async (req, res) => {
      const request = await loadRequest(deps, req.params.id);
      await editApprovedMatchItem(deps, req.user!, request, req.params.itemId, { ...pairingInput(req.body), emailFamily: req.body?.emailFamily === true });
      res.json(await requestDetail(deps, await loadRequest(deps, request.id)));
    }),
  );

  router.post(
    '/matches/:id/items/:itemId/decline',
    h(async (req, res) => {
      const request = await loadRequest(deps, req.params.id);
      await declineMatchItem(deps, req.user!, request, req.params.itemId, str(req.body?.note, 'Note', { max: 1000 }));
      res.json(await requestDetail(deps, await loadRequest(deps, request.id)));
    }),
  );

  router.post(
    '/matches/:id/close',
    h(async (req, res) => {
      await closeMatchRequest(deps, req.user!, await loadRequest(deps, req.params.id));
      res.json(await requestDetail(deps, await loadRequest(deps, req.params.id)));
    }),
  );

  router.get(
    '/mentors',
    h(async (_req, res) => {
      const [mentors, courses, feedback] = await Promise.all([
        deps.store.find<UserRecord>(C.users, { role: 'mentor' }),
        deps.store.find<Course>(C.courses, { active: true }),
        deps.store.find<ClassFeedback>(C.feedback),
      ]);
      const since = new Date(deps.now().getTime() - 90 * ONE_DAY).toISOString();
      const rows: MentorDirectoryRow[] = mentors
        .sort((a, b) => Number(b.active) - Number(a.active) || a.displayName.localeCompare(b.displayName))
        .map((m) => {
          const mine = courses.filter((c) => c.mentorId === m.id);
          const committed = committedHours(m.id, courses);
          const ratings = feedback.filter((f) => f.mentorId === m.id && f.createdAt >= since).map((f) => f.rating);
          return {
            mentor: toAdminUser(m),
            averageRating: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
            ratingCount: ratings.length,
            committedHours: committed,
            remainingHours: Math.round(((m.weeklyCapacityHours ?? 0) - committed) * 10) / 10,
            activeClasses: mine.length,
            studentCount: new Set(mine.flatMap((c) => c.studentIds)).size,
          };
        });
      res.json(rows);
    }),
  );

  // --- Approvals: mentor applications, parent access, gift cards -------------------

  router.get(
    '/approvals/counts',
    h(async (_req, res) => {
      res.json(await approvalCounts());
    }),
  );

  router.get(
    '/approvals/mentors',
    h(async (req, res) => {
      const mentors = await deps.store.find<UserRecord>(C.users, { role: 'mentor' });
      const wanted = req.query.status === 'decided' ? ['approved', 'declined'] : ['pending'];
      res.json(mentors.filter((m) => wanted.includes(m.mentorStatus || '')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toAdminUser));
    }),
  );

  // Emails a mentor who has no CV on file, asking them to add it in the portal.
  router.post(
    '/approvals/mentors/:id/request-cv',
    h(async (req, res) => {
      res.json(toAdminUser(await requestMentorCv(deps, req.params.id)));
    }),
  );

  router.post(
    '/approvals/mentors/:id',
    h(async (req, res) => {
      const decision = req.body?.decision;
      if (decision !== 'approve' && decision !== 'decline') throw badRequest('Choose approve or decline.');
      const mentor = await decideMentor(deps, req.params.id, decision === 'approve', str(req.body?.note, 'Note', { max: 1000 }));
      res.json(toAdminUser(mentor));
    }),
  );

  router.get(
    '/approvals/parents',
    h(async (req, res) => {
      const all = await deps.store.find<ParentLinkRequest>(C.parentRequests);
      const requests = all.filter((r) => (req.query.status === 'decided' ? r.status !== 'pending' : r.status === 'pending')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const people = await usersById(deps, requests.flatMap((r) => [r.parentId, ...r.children.flatMap((c) => [c.suggestedStudentId, c.linkedStudentId])]).filter((x): x is string => Boolean(x)));
      const rows: ParentRequestRow[] = requests
        .filter((r) => people.has(r.parentId))
        .map((request) => {
          const parent = people.get(request.parentId)!;
          return {
            request,
            parent: toAdminUser(parent),
            children: request.children.map((c) => {
              const s = c.suggestedStudentId ? people.get(c.suggestedStudentId) : undefined;
              return {
                ...c,
                suggestedStudent: s ? { id: s.id, displayName: s.displayName, grade: s.grade, schoolName: s.schoolName, parentEmailMatches: Boolean(parent.email && s.parentEmails?.includes(parent.email)) } : undefined,
                linkedStudentName: c.linkedStudentId ? people.get(c.linkedStudentId)?.displayName : undefined,
              };
            }),
          };
        });
      res.json(rows);
    }),
  );

  router.post(
    '/approvals/parents/:id',
    h(async (req, res) => {
      const request = await deps.store.get<ParentLinkRequest>(C.parentRequests, req.params.id);
      if (!request) throw notFound('Request');
      if (req.body?.decision === 'approve') {
        const links = (req.body?.links || {}) as Record<number, string | null>;
        res.json(await approveParentRequest(deps, req.user!, request, links));
      } else if (req.body?.decision === 'decline') {
        res.json(await declineParentRequest(deps, req.user!, request, str(req.body?.note, 'Note', { max: 1000 })));
      } else throw badRequest('Choose approve or decline.');
    }),
  );

  router.get(
    '/approvals/rewards',
    h(async (req, res) => {
      const all = await deps.store.find<RewardRequest>(C.rewards);
      const rewards = all.filter((r) => (req.query.status === 'decided' ? r.status !== 'pending' : r.status === 'pending')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const [people, courses] = await Promise.all([usersById(deps, rewards.map((r) => r.studentId)), deps.store.find<Course>(C.courses)]);
      const titles = new Map(courses.map((c) => [c.id, c.title]));
      const rows: RewardRow[] = rewards.map((reward) => {
        const s = people.get(reward.studentId);
        return { reward, studentName: s?.displayName || 'Former student', grade: s?.grade, courseTitle: titles.get(reward.courseId) || reward.subject, parentEmails: s?.parentEmails || [] };
      });
      res.json(rows);
    }),
  );

  router.post(
    '/approvals/rewards/:id',
    h(async (req, res) => {
      const reward = await deps.store.get<RewardRequest>(C.rewards, req.params.id);
      if (!reward) throw notFound('Request');
      const decision = req.body?.decision;
      if (decision !== 'approve' && decision !== 'decline') throw badRequest('Choose approve or decline.');
      res.json(await decideReward(deps, req.user!, reward, decision === 'approve', str(req.body?.note, 'Note', { max: 1000 })));
    }),
  );

  router.get(
    '/emails',
    h(async (req, res) => {
      const limit = Math.min(Number(req.query.limit) || 100, 500);
      const emails = await deps.store.find<EmailLog>(C.emails);
      res.json(emails.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
    }),
  );

  router.post(
    '/emails/test',
    h(async (req, res) => {
      const to = email(req.body?.to, 'Email', true)!;
      const settings = await getSettings(deps.store);
      const log = await sendEmail(deps, 'test', {
        to: [to],
        subject: `${settings.organizationName}: test email`,
        text: 'This is a test email from the learning platform. If you received it, email delivery works.',
      });
      res.json(log);
    }),
  );

  // Every homework with what it practised, how it was made and how students did, as a JSON file:
  // the data for judging homework quality and training models on it. No names or contact details.
  router.get(
    '/homework-data',
    h(async (_req, res) => {
      const [homework, courses, submissions] = await Promise.all([deps.store.find<Homework>(C.homework), deps.store.find<Course>(C.courses), deps.store.find<Submission>(C.submissions)]);
      const courseById = new Map(courses.map((c) => [c.id, c]));
      const rows: HomeworkDataRow[] = homework
        .sort((a, b) => a.assignedAt.localeCompare(b.assignedAt))
        .map((hw) => {
          const course = courseById.get(hw.courseId);
          const handedIn = submissions.filter((s) => s.homeworkId === hw.id);
          const scores = handedIn.map((s) => s.score).filter((s): s is number => typeof s === 'number');
          return {
            homeworkId: hw.id,
            subject: course?.subject || '',
            gradeLevel: course?.gradeLevel || 0,
            topic: hw.topic,
            learningGoal: hw.learningGoal,
            difficulty: hw.difficulty,
            estimatedMinutes: hw.estimatedMinutes,
            title: hw.title,
            instructions: hw.instructions,
            worksheetFiles: hw.attachments.filter((a) => a.kind === 'file').length,
            aiGenerated: Boolean(hw.aiGenerated),
            aiDraft: hw.aiDraft ? { title: hw.aiDraft.title, instructions: hw.aiDraft.instructions } : undefined,
            changedFromAiDraft: hw.aiDraft ? hw.aiDraft.instructions.trim() !== hw.instructions.trim() || hw.aiDraft.title.trim() !== hw.title.trim() : undefined,
            assignedAt: hw.assignedAt,
            dueAt: hw.dueAt,
            students: course?.studentIds.length || 0,
            handedIn: handedIn.length,
            handedInOnTime: handedIn.filter((s) => homeworkOnTime(hw, s)).length,
            averageScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
          };
        });
      res.setHeader('Content-Disposition', `attachment; filename="homework-data-${monthInZone(deps.now(), 'UTC')}.json"`);
      res.json(rows);
    }),
  );

  router.get(
    '/settings',
    h(async (_req, res) => {
      res.json(await getSettings(deps.store));
    }),
  );

  router.get(
    '/usage',
    h(async (_req, res) => {
      res.json(await usageSummary(deps));
    }),
  );

  router.put(
    '/settings',
    h(async (req, res) => {
      const current = await getSettings(deps.store);
      const b = req.body || {};
      const hours = Array.isArray(b.reminderHours) ? b.reminderHours : current.reminderHours;
      const reminderHours = [...new Set<number>(hours.map((x: unknown) => num(x, 'Reminder hours', { min: 1, max: 168 })!))].sort((x, y) => x - y);
      const next: Settings = {
        ...current,
        organizationName: str(b.organizationName ?? current.organizationName, 'Organization name', { required: true, max: 100 }),
        timezone: timezone(b.timezone, current.timezone),
        recordingAccessDays: num(b.recordingAccessDays ?? current.recordingAccessDays, 'Recording access days', { min: 1, max: 60 })!,
        reminderHours,
        curriculumWindowDays: num(b.curriculumWindowDays ?? current.curriculumWindowDays, 'Curriculum window days', { min: 1, max: 90 })!,
        curriculumWindowOverrideUntil: b.curriculumWindowOverrideUntil === undefined ? current.curriculumWindowOverrideUntil : str(b.curriculumWindowOverrideUntil, 'Window override') ? new Date(b.curriculumWindowOverrideUntil).toISOString() : undefined,
        quizGenerationDay: num(b.quizGenerationDay ?? current.quizGenerationDay, 'Quiz generation day', { min: 1, max: 28 })!,
        quizQuestionCount: num(b.quizQuestionCount ?? current.quizQuestionCount, 'Questions per quiz', { min: 3, max: 10 })!,
        quizAutoPublish: b.quizAutoPublish === undefined ? current.quizAutoPublish : Boolean(b.quizAutoPublish),
        reportDay: num(b.reportDay ?? current.reportDay, 'Report day', { min: 1, max: 28 })!,
        reportDelivery: b.reportDelivery === 'review' ? 'review' : b.reportDelivery === 'auto' ? 'auto' : current.reportDelivery,
        adminNotificationEmail: b.adminNotificationEmail === undefined ? current.adminNotificationEmail : email(b.adminNotificationEmail, 'Abugida email', true)!,
        allowStudentSignup: b.allowStudentSignup === undefined ? current.allowStudentSignup : Boolean(b.allowStudentSignup),
        subjectOptions: b.subjectOptions === undefined ? current.subjectOptions : parseSubjects(b.subjectOptions, 'Subject', true),
        allowMentorSignup: b.allowMentorSignup === undefined ? current.allowMentorSignup : Boolean(b.allowMentorSignup),
        allowParentSignup: b.allowParentSignup === undefined ? current.allowParentSignup : Boolean(b.allowParentSignup),
        siblingDiscountPercent: num(b.siblingDiscountPercent ?? current.siblingDiscountPercent, 'Sibling discount', { min: 0, max: 50 })!,
        quizTimeLimitMinutes: num(b.quizTimeLimitMinutes ?? current.quizTimeLimitMinutes, 'Quiz time limit', { min: 10, max: 60 })!,
        proctoringRetentionDays: num(b.proctoringRetentionDays ?? current.proctoringRetentionDays, 'Snapshot retention', { min: 1, max: 365 })!,
        rewardMinScore: num(b.rewardMinScore ?? current.rewardMinScore, 'Gift card score', { min: 50, max: 100 })!,
        videoMonthlyGb: num(b.videoMonthlyGb ?? current.videoMonthlyGb, 'Recording playback allowance', { min: 0, max: 500 })!,
        aiMonthlyLimitCad: Math.round(num(b.aiMonthlyLimitCad ?? current.aiMonthlyLimitCad, 'AI allowance', { min: 0, max: 100 })! * 100) / 100,
        monthlyCapCad: num(b.monthlyCapCad ?? current.monthlyCapCad, 'Total monthly limit', { min: 2, max: 100 })!,
        updatedAt: deps.now().toISOString(),
      };
      await deps.store.put(C.settings, next);
      res.json(next);
    }),
  );

  router.post(
    '/jobs/run',
    h(async (_req, res) => {
      const result = await runScheduledJobs(deps);
      await deps.store.put(C.meta, { id: 'last_job_run', result });
      res.json(result);
    }),
  );

  return router;
}
