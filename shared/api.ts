import type { StudentProgram } from './grades.ts';
// Response shapes of the REST API, shared by server and client.
import type { MentorReportReview, ReportMetrics, ReportNarrative, ParentReportStatus } from './types.ts';
import type { AppNotification, Attachment, AttendanceMark, ClassSession, ClassType, ClientAgreement, Course, Curriculum, CurriculumWindow, EmailLog, Homework, LastHomeworkStatus, MatchItem, MatchRequest, MentorAgreement, ParentLinkRequest, ParentReport, PrepaidClasses, PublicUser, Quiz, QuizAttempt, QuizStatus, RewardRequest, Role, ScheduleSlot, SessionReport, Settings, Submission } from './types.ts';

export interface SessionView {
  id: string;
  courseId: string;
  courseTitle: string;
  subject: string;
  classType: ClassType;
  startAt: string;
  endAt: string;
  status: ClassSession['status'];
  joinUrl: string;
  rescheduled: boolean;
  topicTitle?: string;
  topicsCovered?: string;
  slides?: Attachment;
  homeworkId?: string;
  /** `streamUrl` plays the class video through the portal; `url` is only set for older links that aren't Google Drive videos. */
  recording?: { state: 'available' | 'expired'; streamUrl?: string; url?: string; availableUntil: string };
  attended?: boolean;
  /** The latest request to move this class, while it waits for the mentor or for a few days after the answer. */
  reschedule?: RescheduleSummary;
  /** A make-up class: when the class it replaces was due to start. */
  makeUpFor?: string;
}

export interface RescheduleSummary {
  id: string;
  status: import('./types.ts').RescheduleRequest['status'];
  proposedStartAt: string;
  originalStartAt: string;
  requesterName: string;
  requesterRole: import('./types.ts').RescheduleRequest['requesterRole'];
  round: number;
  /** How many proposals this class has had (at most RESCHEDULE_MAX_PROPOSALS). */
  proposals: number;
  decidedAt?: string;
  deciderName?: string;
  responseNote?: string;
}

/** A request to move a class, for the mentor. */
export interface MentorRescheduleView {
  request: import('./types.ts').RescheduleRequest;
  courseTitle: string;
  studentName: string;
  /** The mentor's or the student's other classes at the proposed time. */
  clashes: Array<{ title: string; startAt: string }>;
}

/**
 * One homework, for judging (and later training models on) homework quality: what it practised and
 * how it was made, next to how students did. No names or contact details.
 */
export interface HomeworkDataRow {
  homeworkId: string;
  subject: string;
  gradeLevel: number;
  topic?: string;
  learningGoal?: string;
  difficulty?: import('./types.ts').HomeworkDifficulty;
  estimatedMinutes?: number;
  title: string;
  instructions: string;
  worksheetFiles: number;
  aiGenerated: boolean;
  /** The AI's suggestion, when the homework started from one, and whether the mentor changed it. */
  aiDraft?: { title: string; instructions: string };
  changedFromAiDraft?: boolean;
  assignedAt: string;
  dueAt?: string;
  students: number;
  handedIn: number;
  handedInOnTime: number;
  averageScore: number | null;
}

/** A finished class waiting for its mentor's report: the after-class pop-up asks whether it took place. */
export interface PendingClassReport {
  sessionId: string;
  courseTitle: string;
  studentNames: string[];
  startAt: string;
  endAt: string;
}

/** A finished class waiting for the student's rating. */
export interface PendingFeedback {
  sessionId: string;
  courseTitle: string;
  subject: string;
  mentorName: string;
  startAt: string;
  endAt: string;
}

/** Mentor-side view of a session: adds report, recording and reminder details. */
export interface MentorSessionView extends SessionView {
  feedback?: Array<{ rating: number; comment: string; studentName: string; createdAt: string }>;
  notHeld?: import('./types.ts').ClassNotHeld;
  /** The report was sent without a video because of technical issues. */
  noVideo?: import('./types.ts').ClassNoVideo;
  studentNames: string[];
  report?: SessionReport;
  recordingUrl?: string;
  recordingWarnings?: string[];
  remindersSent: string[];
  needsReport: boolean;
  needsRecording: boolean;
}

export interface StudentCourse {
  id: string;
  title: string;
  subject: string;
  gradeLevel: number;
  type: ClassType;
  mentorName: string;
  schedule: ScheduleSlot[];
  timezone: string;
  meetingUrl: string;
  meetingNotes?: string;
  nextSession?: SessionView;
}

export type HomeworkStatus = 'todo' | 'late' | 'submitted' | 'reviewed';

export interface HomeworkView {
  id: string;
  courseId: string;
  courseTitle: string;
  title: string;
  instructions: string;
  attachments: Attachment[];
  dueAt?: string;
  assignedAt: string;
  status: HomeworkStatus;
  submission?: Submission;
  /** Parents only: the files can be opened (one of the child's newest assignments). */
  attachmentsOpen?: boolean;
}

/** Parents can open the files of their child's newest this-many homework assignments. */
export const PARENT_HOMEWORK_FILES = 2;

export interface QuizSummary {
  id: string;
  courseId: string;
  courseTitle: string;
  month: string;
  title: string;
  status: QuizStatus;
  closesAt: string;
  questionCount: number;
  attempt?: Pick<QuizAttempt, 'score' | 'correct' | 'total' | 'submittedAt'>;
}

/**
 * A class's most recent lesson, for "Pick up where you left off": what was covered, the slides, the
 * homework (with where the student is with it) and the recording while it can be watched.
 */
export interface RecentClassView {
  session: SessionView;
  mentorName: string;
  homework?: HomeworkView;
  /** A later class has ended and its report (slides and homework) isn't in yet: when that class started. */
  reportPendingFor?: string;
}

export interface StudentOverview {
  courses: StudentCourse[];
  upcoming: SessionView[];
  /** Each class's latest lesson from the last 14 days, the ones with homework still to do first. */
  recentClasses: RecentClassView[];
  homeworkDue: HomeworkView[];
  recordings: SessionView[];
  openQuizzes: QuizSummary[];
  requests: StudentRequestView[];
}

/** A student's own view of their mentor-pairing requests. */
export interface StudentRequestView {
  id: string;
  kind: MatchRequest['kind'];
  status: MatchRequest['status'];
  createdAt: string;
  removedSubjects: string[];
  items: Array<Pick<MatchItem, 'id' | 'subject' | 'hoursPerWeek' | 'status'> & { mentorName?: string; requestedMentorName?: string }>;
}

/** A mentor as students see them on "Find a mentor": no contact details or schedule. */
export interface MentorListing {
  id: string;
  name: string;
  academicLevel?: string;
  subjects: string[];
  minGrade?: number;
  maxGrade?: number;
  /** Has weekly teaching hours left for a new student. */
  hasRoom: boolean;
  teachesYourGrade: boolean;
}

/** Where one of the student's subjects stands, so "Find a mentor" knows what can be requested. */
export interface StudentSubjectStatus {
  subject: string;
  hoursPerWeek: number;
  status: 'paired' | 'waiting' | 'none';
  /** Paired: the class's mentor. */
  mentorName?: string;
  /** Waiting: the request item, and the mentor the student asked for, if any. */
  itemId?: string;
  requestedMentorId?: string;
}

export interface FindMentorView {
  mentors: MentorListing[];
  subjects: StudentSubjectStatus[];
}

/** A student who asked for this mentor, waiting for the team (mentor dashboard). */
export interface MentorRequestView {
  requestId: string;
  itemId: string;
  studentName: string;
  grade?: number;
  subject: string;
  hoursPerWeek: number;
  requestedAt?: string;
}

export interface StudentProfile {
  user: PublicUser;
  requests: StudentRequestView[];
  subjectOptions: string[];
}

export interface PublicConfig {
  organizationName: string;
  allowStudentSignup: boolean;
  allowMentorSignup: boolean;
  allowParentSignup: boolean;
  siblingDiscountPercent: number;
  subjectOptions: string[];
  academicLevels: string[];
  /** The Abugida team's email address shown wherever people are told to get in touch. */
  contactEmail: string;
  /** OAuth client ID for "Sign in with Google"; empty when it is turned off. */
  googleClientId: string;
}

/** Who an emailed password reset link is for (POST /api/auth/password/reset/check). */
export interface ResetLinkInfo {
  valid: boolean;
  username?: string;
  role?: Role;
}

export interface MentorCandidate {
  mentorId: string;
  name: string;
  subjects: string[];
  minGrade?: number;
  maxGrade?: number;
  capacityHours: number;
  committedHours: number;
  remainingHours: number;
  /** Hours per week when both student and mentor are free (after existing classes). */
  overlapHours: number;
  gradeFit: boolean;
  alsoTeaches: string[];
  alreadyTeachesStudent: boolean;
  fit: 'great' | 'good' | 'partial' | 'unavailable';
  score: number;
  reasons: string[];
  /** Suggested weekly class times, in the student's timezone. */
  proposedSchedule: ScheduleSlot[];
}

export interface MatchRequestRow {
  request: MatchRequest;
  student: Pick<PublicUser, 'id' | 'displayName' | 'grade' | 'schoolName' | 'city' | 'state' | 'country'>;
  /** itemId -> suggested mentor name (or approved mentor). */
  mentorNames: Record<string, string>;
  /** itemId -> the mentor the student asked for. */
  requestedNames: Record<string, string>;
  /** itemId -> the mentor the team picked when assigning by hand (while they can still be paired). */
  teamPickNames: Record<string, string>;
}

export interface MatchItemDetail {
  item: MatchItem;
  mentorName?: string;
  courseTitle?: string;
  /** The class an approved pairing created, as it is now (the team can edit the pairing from here). */
  course?: { id: string; mentorId: string; mentorName?: string; weeklyHours?: number; schedule: ScheduleSlot[]; timezone: string; meetingUrl: string; startDate: string; active: boolean };
  candidates: MentorCandidate[];
}

export interface MatchRequestDetail {
  request: MatchRequest;
  student: PublicUser;
  items: MatchItemDetail[];
  /** Every mentor the team can choose; applicationPending ones are approved when paired. */
  mentors: Array<{ id: string; displayName: string; applicationPending?: boolean }>;
  studentClasses: Array<{ courseId: string; title: string; mentorName: string; schedule: ScheduleSlot[]; timezone: string }>;
}

export interface MentorDirectoryRow {
  mentor: PublicUser;
  averageRating: number | null;
  ratingCount: number;
  committedHours: number;
  remainingHours: number;
  activeClasses: number;
  studentCount: number;
}

export interface NotificationList {
  notifications: AppNotification[];
  /** Unread among the notifications listed (the newest 50). */
  unread: number;
  /** Changes whenever this person's notifications do; send it back as ?since= to check cheaply. */
  version: string;
}

/** GET /api/notifications?since=<version>: the list, or "unchanged" when the version still matches. */
export type NotificationCheck = NotificationList | { unchanged: true; version: string };

export interface StudentCourseDetail {
  course: StudentCourse;
  sessions: SessionView[];
  homework: HomeworkView[];
}

export interface RosterStudent {
  id: string;
  displayName: string;
  username: string;
  grade?: number;
  program?: StudentProgram;
  age?: number;
  schoolName?: string;
  /** Special needs or other notes from the family. */
  notes?: string;
}

export interface MentorProfile {
  user: PublicUser;
  subjectOptions: string[];
  committedHours: number;
}

export interface MentorCourseSummary {
  course: Course;
  students: RosterStudent[];
  nextSession?: SessionView;
  pendingReports: number;
  pendingRecordings: number;
  submissionsToReview: number;
  hasCurriculum: boolean;
}

export interface ReviewItem {
  submission: Submission;
  homeworkTitle: string;
  courseTitle: string;
  studentName: string;
}

/** A student assigned to the mentor, with the profile details mentors need. */
export interface MentorStudentCard {
  student: RosterStudent & { city?: string; state?: string; country?: string; hoursPerWeek?: number; subjects?: string[] };
  classes: Array<{ courseId: string; title: string; subject: string }>;
  submissionsToReview: number;
  lastSubmissionAt?: string;
}

export interface MentorOverview {
  /** False while a self-registered mentor waits for the team's approval. */
  approved: boolean;
  students: MentorStudentCard[];
  /** Students who asked for this mentor and are waiting for the team's decision. */
  requests: MentorRequestView[];
  /** Homework handed in during the last 30 days (reviewed or not). */
  recentWork: ReviewItem[];
  courses: MentorCourseSummary[];
  upcoming: MentorSessionView[];
  pendingReports: MentorSessionView[];
  pendingRecordings: MentorSessionView[];
  toReview: ReviewItem[];
  curriculumWindow: CurriculumWindow;
  aiEnabled: boolean;
  /** The mentor's contractor agreement, once the team has sent it. */
  agreementStatus?: MentorAgreement['status'];
  /** Students' and parents' requests to move a class, waiting for an answer. */
  rescheduleRequests: MentorRescheduleView[];
}

export interface HomeworkWithStats extends Homework {
  submissionCount: number;
  reviewedCount: number;
}

export interface QuizWithStats extends Quiz {
  attemptCount: number;
  averageScore: number | null;
  effectiveStatus: QuizStatus;
}

export interface CurriculumState {
  current: Curriculum | null;
  versions: Curriculum[];
  window: CurriculumWindow;
  canEdit: boolean;
  reason?: string;
}

export interface MentorCourseDetail {
  course: Course;
  mentorName: string;
  students: RosterStudent[];
  sessions: MentorSessionView[];
  homework: HomeworkWithStats[];
  quizzes: QuizWithStats[];
  curriculum: CurriculumState;
  aiEnabled: boolean;
}

export interface MentorSessionDetail {
  session: MentorSessionView;
  /** A request from the student or a parent to move this class, waiting for an answer. */
  rescheduleRequest?: MentorRescheduleView;
  course: Course;
  students: RosterStudent[];
  homework?: Homework;
  /** The homework set before this class, for "Was the last homework done?", and the students who had already handed it in. */
  lastHomework?: { id: string; title: string; alreadyDone: string[] };
  recordingAccessDays: number;
  aiEnabled: boolean;
}

export interface HomeworkReview {
  homework: Homework;
  courseTitle: string;
  submissions: Array<{ submission: Submission; studentName: string }>;
  missing: Array<{ id: string; displayName: string }>;
}

export interface QuizResults {
  quiz: Quiz;
  courseTitle: string;
  effectiveStatus: QuizStatus;
  attempts: Array<{ attempt: QuizAttempt; studentName: string }>;
  notTaken: Array<{ id: string; displayName: string }>;
}

export interface SystemStatus {
  aiEnabled: boolean;
  emailLive: boolean;
  dataBackend: string;
  appUrl: string;
}

export interface AdminOverview {
  counts: { students: number; mentors: number; classes: number; sessionsThisWeek: number; pendingReports: number; pendingRecordings: number; openMatchRequests: number; pendingStudentSetups: number };
  approvals: ApprovalCounts;
  status: SystemStatus;
  lastJobRun?: { ranAt: string; notes: string[] };
  /** Every class happening now or starting in the next 24 hours, soonest first, so the team can join. */
  nextDayClasses: AdminUpcomingClass[];
  /** New class times mentors and families proposed: those waiting for an answer first, then the last two weeks. */
  timeChanges: AdminTimeChange[];
}

/** A proposed new time for one class, as the team sees it on the dashboard. */
export interface AdminTimeChange {
  id: string;
  sessionId: string;
  courseTitle: string;
  requesterName: string;
  requesterRole: 'student' | 'parent' | 'mentor';
  /** Who has to answer: the mentor's name, or "the family". */
  waitingFor: string;
  originalStartAt: string;
  proposedStartAt: string;
  note?: string;
  /** "unanswered": the class or the proposed time came before anyone answered. */
  status: 'pending' | 'accepted' | 'declined' | 'unanswered';
  createdAt: string;
  decidedAt?: string;
  deciderName?: string;
  responseNote?: string;
}

/** A class on the team's dashboard, with the link to join it. */
export interface AdminUpcomingClass {
  sessionId: string;
  courseId: string;
  courseTitle: string;
  subject: string;
  mentorName: string;
  studentNames: string[];
  startAt: string;
  endAt: string;
  status: ClassSession['status'];
  rescheduled: boolean;
  /** The class's meeting link (this class's own link if the mentor set one). */
  joinUrl: string;
}

export interface AdminCourseRow {
  course: Course;
  mentorName: string;
  studentNames: string[];
}

/** A submitted class report in the team's quality-control list. */
export interface ClassReportRow {
  sessionId: string;
  courseId: string;
  courseTitle: string;
  subject: string;
  mentorId: string;
  mentorName: string;
  studentNames: string[];
  startAt: string;
  endAt: string;
  durationMinutes: number;
  firstSubmittedAt: string;
  submittedAt: string;
  absent: number;
  slidesName?: string;
  homeworkTitle?: string;
  hasRecording: boolean;
  /** No video: the mentor reported technical issues (and hasn't added one since). */
  noVideo: boolean;
  reviewedAt?: string;
  reviewedByName?: string;
}

/** Everything in one class report, for the team. */
export interface ClassReportDetail {
  row: ClassReportRow;
  gradeLevel: number;
  timezone: string;
  /** When the class was first scheduled, if it was moved. */
  originalStartAt?: string;
  topicTitle?: string;
  topicsCovered: string;
  notes?: string;
  date: string;
  slides?: Attachment;
  attendance: Array<{ studentName: string; mark: AttendanceMark; joinedAt?: string }>;
  homework?: Homework & { submissions: Array<{ studentName: string; submittedAt?: string; score?: number; reviewedAt?: string; inClass?: boolean }> };
  /** The answer to "Was the last homework done?" */
  lastHomework?: { title: string; students: Array<{ studentName: string; status: LastHomeworkStatus }> };
  recording?: { url: string; addedAt: string; addedByName: string; availableUntil: string };
  /** The mentor reported no video because of technical issues. */
  noVideo?: { note?: string; reportedAt: string; reportedByName: string };
  feedback: Array<{ studentName: string; rating: number; comment: string; createdAt: string }>;
}

/** Weekly class times the team is planning, checked against the mentor's and the student's other classes. */
export interface ClashCheck {
  mentorId: string;
  studentIds: string[];
  schedule: ScheduleSlot[];
  timezone: string;
  startDate: string;
  endDate?: string;
  /** The class being edited, which can't clash with itself. */
  ignoreCourseId?: string;
}

/** Another active class at an overlapping time for the same mentor or student. */
export interface ClassClash {
  courseId: string;
  courseTitle: string;
  mentorName: string;
  /** The mentor teaches the other class too. */
  sameMentor: boolean;
  /** The planned students who are also in the other class. */
  studentNames: string[];
  /** The other class's weekly times that overlap, in its own timezone. */
  slots: ScheduleSlot[];
  timezone: string;
  /** When the two would first overlap. */
  firstAt: string;
}

export interface CurriculumRow {
  course: Course;
  mentorName: string;
  current: Curriculum | null;
  versionCount: number;
}

export interface ReportRow {
  report: ParentReport;
  studentName: string;
  grade?: number;
  /** Each class in the report and whether its mentor has reviewed it. */
  mentorReviews: MentorReviewStatus[];
}

export interface MentorReviewStatus {
  courseId: string;
  courseTitle: string;
  mentorName: string;
  reviewed: boolean;
  note?: string;
  reviewedAt?: string;
}

/** One student's monthly report, as the mentor of one of their classes reviews it. */
export interface MentorReportItem {
  reportId: string;
  month: string;
  status: ParentReportStatus;
  studentId: string;
  studentName: string;
  grade?: number;
  courseId: string;
  courseTitle: string;
  /** This class's figures (attendance, homework, quiz, engagement). */
  course: ReportMetrics['courses'][number];
  narrative: ReportNarrative;
  review?: MentorReportReview;
}

export interface ReportDetail {
  report: ParentReport;
  student: PublicUser;
  email: { subject: string; html: string };
  mentorReviews: MentorReviewStatus[];
}

export type { EmailLog, Settings };

export interface ApprovalCounts {
  mentors: number;
  parents: number;
  rewards: number;
}

export interface ParentRequestRow {
  request: ParentLinkRequest;
  parent: PublicUser;
  children: Array<
    ParentLinkRequest['children'][number] & {
      suggestedStudent?: { id: string; displayName: string; grade?: number; schoolName?: string; parentEmailMatches: boolean };
      linkedStudentName?: string;
    }
  >;
}

export interface RewardRow {
  reward: RewardRequest;
  studentName: string;
  grade?: number;
  courseTitle: string;
  parentEmails: string[];
}

export interface ParentChildSummary {
  student: { id: string; displayName: string; grade?: number; schoolName?: string };
  classes: Array<{ courseId: string; title: string; subject: string; mentorName: string; schedule: ScheduleSlot[]; timezone: string }>;
  nextSession?: SessionView;
  homework: { assigned: number; submitted: number; toDo: number; late: number };
  latestQuiz?: { subject: string; month: string; score: number };
  attendance: { held: number; attended: number };
}

export interface ParentOverview {
  /** Names in the parent's request while the team is still confirming them. */
  pendingNames: string[];
  children: ParentChildSummary[];
  /** Students this parent registered who have not set up their account yet. */
  invited: InvitedStudent[];
}

export interface InvitedStudent {
  id: string;
  name: string;
  /** Where the set-up link went: the student's email, or the parent's when they share it. */
  email: string;
  sentToParent: boolean;
  sentAt: string;
  expired: boolean;
}

/** A student a parent registered who has not set up their account yet, as the team sees it. */
export interface PendingStudentSetup extends InvitedStudent {
  /** The parent who registered them; null if that account no longer exists. */
  parent: { id: string; name: string; email: string } | null;
}

/** What an account set-up link is for, shown before its form. */
export interface InviteInfo {
  valid: boolean;
  kind?: 'parent' | 'student';
  /** Who the account is for. */
  name?: string;
  email?: string;
  phone?: string;
  /** Parent links: the students the new account will follow. */
  studentNames?: string[];
  /** Parent links: a parent account with this email already exists, so the students are added to it. */
  existingAccount?: boolean;
  /** Student links: the parent who registered the student. */
  parent?: import('./types.ts').ParentContact;
  /** Student links sent to the parent's email because the student has no email of their own. */
  sentToParent?: boolean;
}

export interface ParentChildDetail {
  summary: ParentChildSummary;
  upcoming: SessionView[];
  recent: SessionView[];
  homework: HomeworkView[];
  progress: import('./types.ts').StudentProgress;
  quizzes: Array<{ id: string; title: string; month: string; courseTitle: string; score?: number; submittedAt?: string }>;
  reports: Array<{ id: string; month: string; sentAt?: string }>;
}

/** A mentor and where their contractor agreement stands, for the team. */
export interface AgreementRow {
  mentorId: string;
  mentorName: string;
  email?: string;
  /** False when the mentor's account was deactivated after the agreement was sent. */
  active: boolean;
  approvedAt?: string;
  status: MentorAgreement['status'] | 'not_sent';
  effectiveDate?: string;
  draftedAt?: string;
  sentAt?: string;
  /** Reminders sent so far, in hours after sending (24, 48). */
  remindersSent: number[];
  signedAt?: string;
}

export interface AgreementDetail {
  mentor: PublicUser;
  agreement: MentorAgreement | null;
}

export interface AgreementSendResult {
  agreement: MentorAgreement;
  emailStatus: EmailLog['status'];
  emailError?: string;
}

/** This month's metered usage against the monthly allowances in Settings (GET /api/admin/usage). */
export interface MonthlyUsage {
  /** "2026-11": Google's billing month (Pacific time); the allowances reset when it ends. */
  month: string;
  /** First day of next month, e.g. "December 1". */
  resetsOn: string;
  videoGb: number;
  videoLimitGb: number;
  /** Estimated from Google's list prices, rounded up. */
  aiCad: number;
  aiLimitCad: number;
  /** Hosting of the portal and website plus the portal's AI so far; absent until Google's figures were read this month. */
  totalCad?: number;
  capCad: number;
  /** True while recordings and AI wait for next month because the total is close to the cap. */
  capReached: boolean;
  aiRequests: number;
}

/** One family's Client Service Agreement, for the team's list. */
export interface ClientAgreementRow {
  id: string;
  courseId: string;
  studentId: string;
  studentName: string;
  subject: string;
  clientName: string;
  clientEmail?: string;
  clientIsStudent: boolean;
  status: ClientAgreement['status'];
  effectiveDate: string;
  services: string[];
  sentAt: string;
  remindersSent: number[];
  signedAt?: string;
  /** YYYY-MM-DD: the day it was signed (for a paper copy, the date written on it). */
  signedDate?: string;
  /** The family signed a printed copy and sent it in. */
  onPaper?: boolean;
  /** Classes already paid for, as written in the agreement. */
  prepaid?: PrepaidClasses;
}

/** What the person signing sees (POST /api/client-agreement/view): no internal details. */
export interface ClientAgreementView {
  id: string;
  title: string;
  clientName: string;
  studentName: string;
  subject: string;
  effectiveDate: string;
  services: string[];
  status: ClientAgreement['status'];
  timeZone: string;
  signedDate?: string;
  /** Classes already paid for, as written in the agreement. */
  prepaid?: PrepaidClasses;
  /** The agreement as a printable page. */
  html: string;
}

/** "Email me the current link" from an out-of-date signing link. */
export interface ClientAgreementLinkResult {
  /** The address it went to, partly hidden (a•••@example.com). */
  sentTo?: string;
  /** Nothing to sign: the agreement is already signed. */
  signed?: boolean;
  /** Nothing to sign: the team withdrew the agreement. */
  withdrawn?: boolean;
}

export interface ClientAgreementSendResult {
  row: ClientAgreementRow;
  emailStatus: EmailLog['status'] | 'no_email';
  emailError?: string;
}

/** A parent's own agreements (GET /api/parent/agreements), with the link to read or sign each one. */
export interface ParentAgreementLink {
  id: string;
  studentName: string;
  subject: string;
  status: ClientAgreement['status'];
  sentAt: string;
  signedDate?: string;
  link: string;
}
