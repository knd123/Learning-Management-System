import type { ReportMetrics, ReportNarrative } from '../../shared/types.ts';

/** The parent report's wording, built only from the month's numbers and the mentors' own topics. */

const MAX_TOPICS = 12;
const MAX_TOPIC_LENGTH = 160;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const all = (n: number) => (n === 2 ? 'both' : `all ${n}`);
const none = (n: number) => (n === 2 ? 'Neither of the 2' : `None of the ${n}`);
const share = (n: number, of: number) => (of ? n / of : 0);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, '')}…` : s);

/** What was taught, one line each: the topic titles, or from older reports, where mentors typed lists, bullets and full sentences in the class report. */
export function topicLines(topicsCovered: string[]): string[] {
  const lines = topicsCovered
    .flatMap((t) => t.split(/\r?\n/))
    .map((t) => t.replace(/^[\s\-•*–—]+/, '').replace(/[\s.,;]+$/, '').trim())
    .filter((t) => t.length > 2 && !t.endsWith(':'));
  const seen = new Set<string>();
  return lines
    .filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(-MAX_TOPICS)
    .map((t) => clip(t.charAt(0).toUpperCase() + t.slice(1), MAX_TOPIC_LENGTH));
}

/** "Math and Science", "Math, Science and English" */
function joined(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function reportNarrative(m: ReportMetrics, name: string, monthLabel: string): ReportNarrative {
  const strengths: string[] = [];
  const focus: string[] = [];
  const tips: string[] = [];
  const { homeworkAssigned: assigned, homeworkSubmitted: done, homeworkOnTime: onTime, averageHomeworkScore: grade, engagement: e } = m;
  const missedClasses = m.classesScheduled - m.classesAttended;

  // Attendance
  if (m.classesScheduled && !missedClasses) strengths.push(m.classesScheduled === 1 ? `${name} attended the class held this month.` : `${name} attended ${all(m.classesScheduled)} classes.`);
  else if (share(m.classesAttended, m.classesScheduled) >= 0.85) strengths.push(`${name} attended ${m.classesAttended} of ${m.classesScheduled} classes.`);
  else if (missedClasses) {
    focus.push(`${name} missed ${missedClasses} of ${count(m.classesScheduled, 'class', 'classes')}. Each class builds on the one before, so regular attendance makes a real difference.`);
    tips.push(`Put ${name}'s class times on the family calendar. If a time no longer works, ask for a new one in the portal before the class.`);
  }

  // Homework: how much, how prompt and how well
  if (assigned) {
    const behind = m.courses.filter((c) => c.homeworkAssigned && share(c.homeworkSubmitted || 0, c.homeworkAssigned) < 0.7);
    const where = m.courses.length > 1 && behind.length && behind.length < m.courses.length ? ` Most of what is missing is in ${joined([...new Set(behind.map((c) => c.subject))])}.` : '';
    if (done === assigned) strengths.push(assigned === 1 ? `${name} finished the homework assigned this month.` : `${name} finished ${all(assigned)} homework assignments.`);
    else if (share(done, assigned) >= 0.7) strengths.push(`${name} finished ${done} of ${assigned} homework assignments.`);
    else {
      focus.push(done ? `${name} finished ${done} of ${assigned} homework assignments.${where}` : assigned === 1 ? `The homework assigned this month has not been handed in yet.` : `${none(assigned)} homework assignments has been handed in yet. Practice between classes is what makes a lesson stick.`);
      tips.push(`Ask ${name} to show you the finished homework before each class. It can be done on paper: bring the pages to the next class and show the mentor, or upload a photo in the portal.`);
    }
    if (done >= 2 && share(onTime, done) < 0.5) {
      focus.push(`${onTime ? `Only ${onTime} of the ${done}` : none(done)} finished assignments ${onTime > 1 ? 'were' : 'was'} on time.`);
      tips.push(`Choose a set time for homework the day after class, while the lesson is still fresh.`);
    }
    if (grade !== null && grade >= 80) strengths.push(`Homework grades averaged ${grade}%.`);
    else if (grade !== null && grade < 70) {
      focus.push(`Homework grades averaged ${grade}%, so some topics need more practice.`);
      tips.push(`Look at the mentor's comments on graded homework together, and have ${name} redo one question that went wrong.`);
    }
  }

  // Monthly quiz
  const quizTopics = m.courses
    .flatMap((c) => Object.entries(c.topicBreakdown).map(([topic, s]) => ({ topic: `${topic} (${c.subject})`, total: s.total, pct: s.total ? Math.round((100 * s.correct) / s.total) : 0 })))
    .filter((t) => t.total)
    .sort((a, b) => b.pct - a.pct);
  strengths.push(...quizTopics.filter((t) => t.pct >= 80).slice(0, 2).map((t) => `Strong understanding of ${t.topic}: ${t.pct}% on the monthly quiz.`));
  focus.push(...quizTopics.filter((t) => t.pct < 60).slice(-2).reverse().map((t) => `${t.topic} needs more practice: ${t.pct}% on the monthly quiz.`));

  // Recordings and worksheets opened in the portal
  if (e?.recordingsAvailable && share(e.recordingsWatched, e.recordingsAvailable) >= 0.75) strengths.push(`${name} watched ${e.recordingsWatched} of ${count(e.recordingsAvailable, 'class recording')} again to review.`);
  else if (e && e.recordingsAvailable >= 2 && share(e.recordingsWatched, e.recordingsAvailable) < 0.5) {
    focus.push(`${name} watched ${e.recordingsWatched} of ${e.recordingsAvailable} class recordings.`);
    tips.push('Watch part of a class recording together in the portal. They are available for a few days after each class.');
  }

  // Something to talk about at home, from the latest topic short enough to read naturally.
  for (const c of m.courses) {
    const topic = topicLines(c.topicsCovered).filter((t) => t.length <= 80 && !/^(covered|did|reviewed|revised)\b|\bwe\b/i.test(t)).at(-1);
    if (!topic) continue;
    tips.push(`Ask ${name} to teach you something from ${c.subject}. A recent topic was “${topic}”.`);
    break;
  }
  if (!tips.length) tips.push(`Ask ${name} to explain one thing from this week's class in their own words.`);

  if (!strengths.length) strengths.push(m.classesAttended ? `${name} took part in ${count(m.classesAttended, 'class', 'classes')} this month.` : `${name}'s mentors are ready to help ${name} get going again next month.`);
  if (!focus.length) focus.push(`No concerns this month. Keeping the same routine will help ${name} keep improving.`);

  const scores = m.courses.filter((c) => c.quizScore !== null).map((c) => `${c.subject} ${c.quizScore}%`);
  const summary = [
    m.classesScheduled ? `In ${monthLabel}, ${name} attended ${m.classesAttended} of ${count(m.classesScheduled, 'class', 'classes')}${assigned ? ` and finished ${done} of ${count(assigned, 'homework assignment')}` : ''}.` : assigned ? `In ${monthLabel}, ${name} finished ${done} of ${count(assigned, 'homework assignment')}.` : `Here is ${name}'s report for ${monthLabel}.`,
    scores.length ? `Monthly quiz results: ${scores.join(', ')}.` : '',
    m.courses.length > 1 ? `${name} studied ${joined([...new Set(m.courses.map((c) => c.subject))])} this month.` : '',
  ].filter(Boolean).join(' ');
  return { summary, strengths: strengths.slice(0, 4), focusAreas: focus.slice(0, 4), recommendations: tips.slice(0, 3) };
}
