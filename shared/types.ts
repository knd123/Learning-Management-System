import type { StudentProgram } from './grades.ts';
// Types shared by the API server and the React client.

export type Role = 'student' | 'parent' | 'mentor' | 'admin';

/** A parent or guardian on a student's profile. */
export interface ParentContact {
  name: string;
  email: string;
  phone: string;
}

/** A weekly time window when someone is free, as wall-clock times in their own timezone. */
export interface AvailabilityWindow {
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  start: string; // HH:MM
  end: string; // HH:MM
}

/** A user as returned by the API (never includes credentials). */
/** Mentors' bank account numbers, at Commercial Bank of Ethiopia and/or Bank of Abyssinia. */
export interface BankAccounts {
  cbe?: string;
  abyssinia?: string;
}

export interface PublicUser {
  id: string;
  username: string;
  role: Role;
  displayName: string;
  email?: string;
  timezone: string;
  /** Where the person lives: an ISO country code such as "US", "CA" or "ET". */
  country?: string;
  active: boolean;
  mustChangePassword?: boolean;
  createdAt: string;
  lastLoginAt?: string;
  /** Students: subjects they want tutoring in. Mentors: subjects they teach. */
  subjects?: string[];
  /** Weekly availability (students and mentors), in `timezone`. */
  availability?: AvailabilityWindow[];
  // Student-only fields
  /** Pre-K is -1, Kindergarten 0 (see shared/grades.ts). */
  grade?: number;
  /** Bright Start for younger children; absent means 1-on-1 tutoring (grades 3–12). */
  program?: StudentProgram;
  /** Age in years, as given at sign-up or last profile change (ageGivenAt). */
  age?: number;
  ageGivenAt?: string;
  schoolName?: string;
  city?: string;
  state?: string;
  /** Total hours of tutoring per week; the sum of `subjectHours` when the student chose hours per subject. */
  hoursPerWeek?: number;
  /** Hours of tutoring per week the student wants in each subject (keys match `subjects`). */
  subjectHours?: Record<string, number>;
  /** Special needs or anything the team should know. Shared with the student's mentors. */
  notes?: string;
  /** The one or two parents or guardians the student listed. The first is also in parentName / parentPhone. */
  parents?: ParentContact[];
  parentName?: string;
  /** Who gets the monthly reports: the listed parents, plus any parent the team linked. */
  parentEmails?: string[];
  parentPhone?: string;
  /** The student's own Google account, for "Sign in with Google" when it isn't their email on file. */
  googleEmail?: string;
  // Mentor-only fields
  minGrade?: number;
  maxGrade?: number;
  weeklyCapacityHours?: number;
  academicLevel?: string;
  /** The mentor's CV, sent with the application or added later. Only the mentor and the Abugida team can open it. */
  cv?: Attachment;
  /** When the team last emailed the mentor asking for their CV. */
  cvRequestedAt?: string;
  /** A professional headshot. Only the mentor and the Abugida team can open it. */
  photo?: Attachment;
  /** Where the mentor is paid. Only the mentor and the Abugida team see the numbers. */
  bankAccounts?: BankAccounts;
  /** When the mentor confirmed the evening teaching hours (Addis Ababa time) at sign-up. */
  teachingHoursConfirmedAt?: string;
  /** When the mentor confirmed watching the onboarding recording at sign-up. */
  onboardingWatchedAt?: string;
  /** Self-registered mentors wait for the team's approval before they can be paired. */
  mentorStatus?: 'pending' | 'approved' | 'declined';
  /** When the team approved the mentor's application (the effective date of their contractor agreement). */
  approvedAt?: string;
  // Mentor and parent contact
  phone?: string;
  /** Mentors: a second number to reach them in an emergency. */
  alternatePhone?: string;
  // Parent-only fields
  /** Students this parent may follow (approved by the team). */
  linkedStudentIds?: string[];
}

export interface ScheduleSlot {
  /** 0 = Sunday ... 6 = Saturday, in the class's timezone. */
  weekday: number;
  /** 24h wall-clock start time, "HH:MM", in the class's timezone. */
  startTime: string;
  durationMinutes: number;
}

export type ClassType = 'one_on_one' | 'group';

export interface Course {
  id: string;
  title: string;
  subject: string;
  gradeLevel: number;
  type: ClassType;
  mentorId: string;
  studentIds: string[];
  schedule: ScheduleSlot[];
  timezone: string;
  /** Meeting link (Zoom / Google Meet / Teams) assigned by the mentor. */
  meetingUrl: string;
  meetingNotes?: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  /** When true, mentors get recording-upload reminders after each class. */
  requiresRecording: boolean;
  /** Tutoring hours per week agreed at pairing (counts against mentor capacity). */
  weeklyHours?: number;
  /** Match request this class was created from, if any. */
  matchRequestId?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MatchItemStatus = 'pending' | 'approved' | 'declined';

/** One subject a student needs a mentor for. */
export interface MatchItem {
  id: string;
  subject: string;
  hoursPerWeek: number;
  status: MatchItemStatus;
  /** The platform's best suggestion when the request was made. */
  suggestedMentorId?: string;
  /** The mentor the student asked for on "Find a mentor". Only the team can approve the pairing. */
  requestedMentorId?: string;
  requestedAt?: string;
  /** The mentor the team picked when pairing the student by hand; preselected for approval. */
  teamMentorId?: string;
  /** Mentor approved by the team. */
  mentorId?: string;
  /** The 1-on-1 class created on approval. */
  courseId?: string;
  note?: string;
  decidedAt?: string;
  decidedBy?: string;
  /** Set when the team corrected the approved pairing (mentor, hours or class times). */
  editedAt?: string;
  editedBy?: string;
}

/** A student's request for mentor pairing (at sign-up, after changing subjects, or for a mentor they chose). */
export interface MatchRequest {
  id: string;
  studentId: string;
  /** team: the Abugida team paired the student by hand. */
  kind: 'new_student' | 'subject_change' | 'mentor_request' | 'team';
  status: 'open' | 'closed';
  items: MatchItem[];
  /** Subjects the student asked to drop (subject changes only). */
  removedSubjects: string[];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

/** In-app notification shown under the bell icon. */
export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  body: string;
  link?: string;
  createdAt: string;
  readAt?: string;
}

export type Attachment =
  | { kind: 'file'; fileId: string; name: string; size: number; mime: string }
  | { kind: 'link'; url: string; name: string };

export type AttendanceMark = 'present' | 'late' | 'absent';

export type LastHomeworkStatus = 'in_class' | 'online' | 'not_done';

export interface LastHomeworkCheck {
  homeworkId: string;
  title: string;
  status: Record<string, LastHomeworkStatus>;
}

export interface SessionReport {
  /** The latest save; `firstSubmittedAt` keeps when the mentor first sent it. */
  submittedAt: string;
  firstSubmittedAt?: string;
  submittedBy: string;
  date: string; // YYYY-MM-DD the class took place
  durationMinutes: number;
  /** A short title for the topic covered, used in the monthly parent reports (older reports don't have one). */
  topicTitle?: string;
  topicsCovered: string;
  notes?: string;
  slides?: Attachment;
  shareSlidesWithStudents: boolean;
  homeworkId?: string;
  attendance: Record<string, AttendanceMark>;
  /** "Was the last homework done?": the homework before this class, per student. */
  lastHomework?: LastHomeworkCheck;
  /** When the report went to the student and the family (once, on the first submission). */
  familySentAt?: string;
}

export interface SessionRecording {
  /** The Google Drive link the mentor pasted. Never sent to students or parents. */
  url: string;
  driveFileId?: string;
  /** Needed to read files that were link-shared before Google's 2021 security update. */
  driveResourceKey?: string;
  addedAt: string;
  addedBy: string;
  /** Students can watch until this instant (class end + recording access days). */
  availableUntil: string;
}

export type SessionStatus = 'scheduled' | 'cancelled';

/** Why a class didn't take place, as the mentor reported it. */
export type NotHeldReason = 'mentor_emergency' | 'student_emergency' | 'family_request';

/** A class the mentor reported as not taking place (before it, or in the class report). The team is told. */
export interface ClassNotHeld {
  reason: NotHeldReason;
  /** Details for the Abugida team. */
  note?: string;
  reportedAt: string;
  reportedBy: string;
  /** Reported once the class time had started, instead of in advance. */
  afterStart: boolean;
  /** What happens instead: the class moved to another day (a make-up class with its own report), or this week is skipped. */
  followUp?: 'makeup' | 'skip';
  /** The make-up class, when the class moved to another day. */
  makeUp?: { sessionId: string; startAt: string };
}

/**
 * A proposal to move one class to a new time (at least 48 hours ahead), from the mentor or from the
 * student or a parent. The other side accepts (only this class moves) or declines, optionally
 * proposing another time instead: a class gets at most two proposals.
 */
export interface RescheduleRequest {
  id: string;
  sessionId: string;
  courseId: string;
  mentorId: string;
  /** The student whose class it is. */
  studentId: string;
  requestedBy: string;
  requesterRole: 'student' | 'parent' | 'mentor';
  requesterName: string;
  /** 1 for the first proposal on this class, 2 for the one more round after it. */
  round: number;
  /** The class time when the request was made. */
  originalStartAt: string;
  proposedStartAt: string;
  note?: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  deciderName?: string;
  responseNote?: string;
}

/**
 * The mentor sent the class report without a video, citing technical issues. Kept even if a video
 * is added later, because the team counts how often each mentor does this.
 */
export interface ClassNoVideo {
  reason: 'technical_issues';
  note?: string;
  reportedAt: string;
  reportedBy: string;
}

export interface ClassSession {
  id: string;
  courseId: string;
  startAt: string; // ISO UTC
  endAt: string; // ISO UTC
  /** Slot this session was generated from; stays fixed when rescheduled. */
  originalStartAt: string;
  status: SessionStatus;
  /** Set (with status "cancelled") when the mentor reports the class didn't or won't take place. */
  notHeld?: ClassNotHeld;
  /** This is a make-up class for a class that didn't take place (it has its own report). */
  makeUpFor?: { sessionId: string; startAt: string };
  meetingUrlOverride?: string;
  /** Set when the report was sent without a video because of technical issues. */
  noVideo?: ClassNoVideo;
  joins?: Record<string, string>; // studentId -> first join time
  report?: SessionReport;
  recording?: SessionRecording;
  /** Recording reminders already sent: hours after class -> sent time. */
  reminders?: Record<string, string>;
  /** The Abugida team checked the class report (quality control). */
  qcReview?: { at: string; by: string };
  createdAt: string;
  updatedAt: string;
}

export type HomeworkDifficulty = 'easier' | 'standard' | 'challenging';

export interface Homework {
  id: string;
  courseId: string;
  mentorId: string;
  sessionId?: string;
  title: string;
  instructions: string;
  attachments: Attachment[];
  dueAt?: string;
  assignedAt: string;
  aiGenerated?: boolean;
  // What the homework practises, in a fixed shape: it steers the AI draft, and with the students'
  // results it is the data for judging (and later training on) homework quality.
  topic?: string;
  /** What the student should be able to do afterwards. */
  learningGoal?: string;
  difficulty?: HomeworkDifficulty;
  estimatedMinutes?: number;
  /** The AI's suggestion as generated, kept beside the mentor's final version. */
  aiDraft?: { title: string; instructions: string; generatedAt: string };
  createdAt: string;
  updatedAt: string;
}

/** An AI homework suggestion, kept so the homework assigned from it can record the original. */
export interface HomeworkAiDraft {
  id: string;
  courseId: string;
  mentorId: string;
  title: string;
  instructions: string;
  createdAt: string;
}

export interface Submission {
  id: string; // `${homeworkId}__${studentId}`
  homeworkId: string;
  courseId: string;
  studentId: string;
  text: string;
  attachments: Attachment[];
  submittedAt: string;
  updatedAt: string;
  score?: number; // 0-100
  feedback?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  /** The mentor saw the finished homework in class, so it counts as handed in without an upload. */
  inClass?: { markedBy: string; markedAt: string; /** The class it was brought to, when answered in that class's report. */ sessionId?: string };
}

export interface Curriculum {
  id: string;
  courseId: string;
  quarter: string; // e.g. 2026-Q4
  version: number;
  title: string;
  content: string;
  attachments: Attachment[];
  submittedBy: string;
  createdAt: string;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  topic: string;
}

export type QuizStatus = 'draft' | 'published' | 'closed';

export interface Quiz {
  id: string; // `${courseId}__${YYYY-MM}`
  courseId: string;
  month: string; // YYYY-MM
  title: string;
  status: QuizStatus;
  questions: QuizQuestion[];
  sourceHomeworkIds: string[];
  curriculumId?: string;
  generatedBy: 'ai' | 'manual';
  closesAt: string;
  createdAt: string;
  publishedAt?: string;
}

/** Quiz as a student sees it before attempting: no answers or explanations. */
export interface StudentQuizView {
  id: string;
  courseId: string;
  courseTitle: string;
  month: string;
  title: string;
  status: QuizStatus;
  closesAt: string;
  /** Empty until the student starts the timed, proctored sitting. */
  questions: Array<Pick<QuizQuestion, 'id' | 'prompt' | 'options' | 'topic'> & Partial<Pick<QuizQuestion, 'answerIndex' | 'explanation'>>>;
  questionCount: number;
  timeLimitMinutes: number;
  /** Present while a sitting is in progress (e.g. after a page refresh). */
  session?: { startedAt: string; deadline: string; /** Measured on the server, so a wrong device clock can't stretch the time. */ remainingSeconds: number; answers: number[] };
  attempt?: QuizAttempt;
}

export interface TopicScore {
  correct: number;
  total: number;
}

export interface QuizAttempt {
  id: string; // `${quizId}__${studentId}`
  quizId: string;
  courseId: string;
  studentId: string;
  month: string;
  /** -1 = unanswered (time ran out). */
  answers: number[];
  correct: number;
  total: number;
  score: number; // 0-100
  topicBreakdown: Record<string, TopicScore>;
  submittedAt: string;
  /** Summary of the proctored sitting (absent for quizzes taken before proctoring). */
  proctoring?: ProctoringSummary;
}

export type ProctorEventType =
  | 'started'
  | 'resumed'
  | 'tab_hidden'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'camera_off'
  | 'no_face'
  | 'multiple_faces'
  | 'copy_paste'
  | 'auto_submitted';

export interface ProctorEvent {
  type: ProctorEventType;
  at: string;
  detail?: string;
}

export interface ProctoringSummary {
  startedAt: string;
  durationSeconds: number;
  autoSubmitted: boolean;
  snapshotCount: number;
  /** Counts of integrity events (tab switches, leaving full screen, camera off…). */
  flags: Partial<Record<ProctorEventType, number>>;
}

/** A timed, webcam-proctored sitting of a monthly quiz. */
export interface QuizSession {
  id: string; // `${quizId}__${studentId}`
  quizId: string;
  courseId: string;
  studentId: string;
  status: 'active' | 'submitted';
  consentAt: string;
  startedAt: string;
  deadline: string;
  answers: number[];
  events: ProctorEvent[];
  snapshots: Array<{ fileId: string; at: string }>;
  submittedAt?: string;
}

/** A student's 1–5 star rating after a class. */
export interface ClassFeedback {
  id: string; // `${sessionId}__${studentId}`
  sessionId: string;
  courseId: string;
  studentId: string;
  mentorId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

/** A parent asking to follow their child (and possibly registering siblings). */
export interface ParentLinkRequest {
  id: string;
  parentId: string;
  status: 'pending' | 'approved' | 'declined';
  children: Array<{ name: string; grade?: number; isSibling: boolean; suggestedStudentId?: string; linkedStudentId?: string }>;
  siblingDiscount: boolean;
  discountPercent: number;
  note?: string;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
}

/** Gift card for two months in a row of top monthly-quiz scores. */
export interface RewardRequest {
  id: string; // `${studentId}__${courseId}__${month}`
  studentId: string;
  courseId: string;
  subject: string;
  months: string[];
  scores: number[];
  /** Integrity events recorded while the qualifying quizzes were taken. */
  integrityFlags: number;
  status: 'pending' | 'approved' | 'declined';
  note?: string;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
}

/** What the student opened in the portal: of the recordings, slides and worksheets they had, how many. */
export interface EngagementCounts {
  recordingsAvailable: number;
  recordingsWatched: number;
  slidesAvailable: number;
  slidesOpened: number;
  worksheetsAvailable: number;
  worksheetsOpened: number;
}

export interface ReportMetrics {
  month: string;
  classesScheduled: number;
  classesAttended: number;
  attendanceRate: number | null;
  homeworkAssigned: number;
  homeworkSubmitted: number;
  homeworkOnTime: number;
  averageHomeworkScore: number | null;
  courses: Array<{
    courseId: string;
    courseTitle: string;
    subject: string;
    mentorName: string;
    quizScore: number | null;
    topicBreakdown: Record<string, TopicScore>;
    topicsCovered: string[];
    /** This class only (older reports don't have these). */
    classesScheduled?: number;
    classesAttended?: number;
    homeworkAssigned?: number;
    homeworkSubmitted?: number;
    engagement?: EngagementCounts;
  }>;
  quizTrend: Array<{ month: string; score: number }>;
  /** Recordings, slides and worksheets opened (tracked from December 2026). */
  engagement?: EngagementCounts;
}

export interface CourseProgress {
  courseId: string;
  courseTitle: string;
  subject: string;
  quizHistory: Array<{ month: string; score: number }>;
  topics: Array<{ topic: string; correct: number; total: number; pct: number }>;
  homeworkAssigned: number;
  homeworkSubmitted: number;
  averageHomeworkScore: number | null;
  classesHeld: number;
  classesAttended: number;
}

export interface StudentProgress {
  student: { id: string; displayName: string; grade?: number };
  courses: CourseProgress[];
  overallQuizTrend: Array<{ month: string; score: number }>;
}

export interface ReportNarrative {
  summary: string;
  strengths: string[];
  focusAreas: string[];
  recommendations: string[];
}

export type ParentReportStatus = 'draft' | 'sent' | 'failed' | 'skipped';

export interface MentorReportReview {
  mentorId: string;
  /** Shown to the family under the class, signed with the mentor's first name. */
  note?: string;
  reviewedAt: string;
}

export interface ParentReport {
  id: string; // `${studentId}__${YYYY-MM}`
  studentId: string;
  month: string;
  status: ParentReportStatus;
  metrics: ReportMetrics;
  narrative: ReportNarrative;
  generatedBy: 'ai' | 'template';
  /** Each class's mentor reviews the draft and may add a note for the family, by class id. */
  mentorReviews?: Record<string, MentorReportReview>;
  recipients: string[];
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  error?: string;
}

export type EmailKind =
  | 'recording_reminder'
  | 'parent_report'
  | 'curriculum_window'
  | 'new_student'
  | 'subject_change'
  | 'hours_change'
  | 'mentor_request'
  | 'pairing'
  | 'class_feedback'
  | 'mentor_application'
  | 'parent_request'
  | 'reward'
  | 'account'
  | 'password_reset'
  | 'invite'
  | 'class_not_held'
  | 'class_report'
  | 'cv_request'
  | 'agreement'
  | 'no_video'
  | 'mentor_standards'
  | 'reschedule'
  | 'missed_homework'
  | 'report_review'
  | 'test';

/**
 * A mentor's Independent Contractor Agreement (one per mentor, id `ica_<mentorId>`). The text is
 * saved filled in, so what the mentor signs never changes. Only the mentor and the team see it.
 */
/**
 * A family's Client Service Agreement for one class, drawn up and emailed when the team approves the
 * class (classes approved before this feature have none). The filled-in text is saved with it.
 */
/** Classes the family has already paid for, written into their agreement (section 2.5). */
export interface PrepaidClasses {
  classes: number;
  /** YYYY-MM-DD: the date of the first paid class. */
  from: string;
}

export interface ClientAgreement {
  /** "csa_<class id>" */
  id: string;
  courseId: string;
  studentId: string;
  studentName: string;
  subject: string;
  templateVersion: string;
  title: string;
  /** The first parent or guardian on the student's profile (the student, when none is listed). Typed to sign. */
  clientName: string;
  /** Lower case. Where the link to sign goes. */
  clientEmail?: string;
  /** No parent was listed, so the student is the client. */
  clientIsStudent?: boolean;
  /** The class's timezone: dates in the agreement are in it. */
  timeZone: string;
  /** YYYY-MM-DD: the day the team approved the class. */
  effectiveDate: string;
  /** "Services Provided", one line per class, from its weekly schedule. */
  services: string[];
  /** Where sessions are held, from the class's meeting link. */
  platform: string;
  body: import('./agreement.ts').AgreementBlock[];
  /** Signed for the Company on the effective date. */
  company: { name: string; signatory: string; title: string; signedDate: string };
  /** "withdrawn": the team took it back unsigned (sent in error); kept for the record, nothing to sign. */
  status: 'awaiting_signature' | 'signed' | 'withdrawn';
  withdrawn?: { at: string; by: string };
  /** When the client was last emailed the link to sign; reminders count from here. */
  sentAt: string;
  /**
   * Earlier sends, kept so that links emailed before 2026-11-21 (whose code was tied to the send time)
   * keep working after the agreement is sent again to the same address.
   */
  earlierSends?: Array<{ at: string; to?: string }>;
  /** Classes already paid for, if the team added them; part of the written text. */
  prepaid?: PrepaidClasses;
  /** Reminder emails sent, by hours after `sentAt`. */
  reminders?: Record<string, string>;
  signature?: {
    name: string;
    /** Drawn in the portal. Not set when the client signed a printed copy. */
    drawing?: { path: string; viewBox: string };
    /** When the client signed in the portal, or when the team recorded their paper copy. */
    signedAt: string;
    /** YYYY-MM-DD in the class's timezone; for a paper copy, the date written on it. */
    signedDate: string;
    /** The client signed a printed copy and sent it in; the team recorded it and keeps the copy. */
    onPaper?: { recordedBy: string };
    ip?: string;
    userAgent?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface MentorAgreement {
  id: string;
  mentorId: string;
  templateVersion: string;
  title: string;
  /** The mentor's full legal name, as written in the agreement and typed to sign it. */
  contractorName: string;
  /** YYYY-MM-DD: the day the team approved the mentor (or sent the agreement, for mentors approved earlier). */
  effectiveDate: string;
  body: import('./agreement.ts').AgreementBlock[];
  /** Signed for Abugida Education on the effective date. */
  company: { name: string; signatory: string; title: string; signedDate: string };
  /** A draft is for the team to review: the mentor can't see it and isn't emailed until the team sends it. */
  status: 'draft' | 'awaiting_signature' | 'signed';
  /** When the team drafted it, if it started as a draft. */
  draftedAt?: string;
  /** When the mentor was last emailed to sign; reminders count from here. Not set on drafts. */
  sentAt?: string;
  /** Reminder emails sent, by hours after `sentAt` ("24", "48"). */
  reminders?: Record<string, string>;
  signature?: {
    /** The full legal name the mentor typed when signing (it must match `contractorName`). */
    name: string;
    /** The signature the mentor drew, as an SVG path (made by the server from the strokes). */
    drawing?: { path: string; viewBox: string };
    signedAt: string;
    /** YYYY-MM-DD in the mentor's timezone. */
    signedDate: string;
    ip?: string;
    userAgent?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface EmailLog {
  id: string;
  kind: EmailKind;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  status: 'sent' | 'logged' | 'failed';
  error?: string;
  relatedId?: string;
  createdAt: string;
}

export interface Settings {
  id: 'global';
  organizationName: string;
  /** Timezone used to decide month/quarter boundaries for quizzes, reports and curricula. */
  timezone: string;
  recordingAccessDays: number;
  reminderHours: number[];
  curriculumWindowDays: number;
  /** When set in the future, the curriculum window is open regardless of the quarter. */
  curriculumWindowOverrideUntil?: string;
  quizGenerationDay: number;
  quizQuestionCount: number;
  quizAutoPublish: boolean;
  reportDay: number;
  reportDelivery: 'auto' | 'review';
  /** Team inbox for new sign-ups and subject-change requests. */
  /** The company's one email address: team notifications go here and everyone is told to write to it. */
  adminNotificationEmail: string;
  /** Lets students create their own account from the sign-in page. */
  allowStudentSignup: boolean;
  /** Subjects offered on the sign-up form and used for mentor matching. */
  subjectOptions: string[];
  allowMentorSignup: boolean;
  allowParentSignup: boolean;
  siblingDiscountPercent: number;
  quizTimeLimitMinutes: number;
  /** Webcam snapshots from proctored quizzes are deleted after this many days. */
  proctoringRetentionDays: number;
  /** A score of at least this on four monthly quizzes in a row, in one class, earns a Starbucks gift card. */
  rewardMinScore: number;
  /**
   * Class recordings play through the portal, and Google bills each gigabyte sent (about CA$0.20).
   * Playback pauses for the rest of the month once students have played this much.
   */
  videoMonthlyGb: number;
  /** AI features (quizzes, report wording, homework drafts) pause for the rest of the month once they have cost this much. */
  aiMonthlyLimitCad: number;
  /**
   * The most the portal and website may cost in a month, all Google Cloud costs together except the website's
   * own assistant (which has its own CA$2 limit). Recordings and the portal's AI pause a little before it.
   */
  monthlyCapCad: number;
  updatedAt: string;
}

export interface CurriculumWindow {
  quarter: string;
  open: boolean;
  opensAt: string;
  closesAt: string;
  nextOpensAt: string;
  overrideActive: boolean;
}

export interface ApiError {
  error: string;
}
