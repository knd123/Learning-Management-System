/**
 * Grades and programs. Grades are numbers: Pre-K is -1, Kindergarten 0, then 1 to 12.
 * Bright Start is the program for younger children, ages 3–8 (Pre-K to Grade 3); everyone else is in
 * 1-on-1 tutoring for grades 3–12.
 */

export type StudentProgram = 'tutoring' | 'bright_start';

export const LOWEST_GRADE = -1;
export const HIGHEST_GRADE = 12;
export const MIN_AGE = 3;
export const MAX_AGE = 25;

export const BRIGHT_START_AGES: [number, number] = [3, 8];

export const PROGRAMS: Record<StudentProgram, { label: string; grades: [number, number]; description: string }> = {
  tutoring: { label: '1-on-1 tutoring', grades: [3, 12], description: 'Grades 3–12: STEM, English and test prep with a mentor of their own.' },
  bright_start: { label: 'Bright Start', grades: [-1, 3], description: 'For younger learners, ages 3–8: early reading, numbers and a love of learning.' },
};

/** "Pre-K", "Kindergarten", "Grade 5". */
export function gradeLabel(grade: number): string {
  if (grade === -1) return 'Pre-K';
  if (grade === 0) return 'Kindergarten';
  return `Grade ${grade}`;
}

/** "Grade 5", "Kindergarten", or undefined when the grade isn't known. */
export function gradeText(grade: number | undefined | null): string | undefined {
  return grade === undefined || grade === null ? undefined : gradeLabel(grade);
}

/** Every grade from `from` to `to`, for drop-downs. */
export function gradeRange(from = LOWEST_GRADE, to = HIGHEST_GRADE): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export const programOf = (student: { program?: StudentProgram }): StudentProgram => student.program || 'tutoring';

/** Why this grade doesn't belong in the program, or undefined. */
export function programGradeProblem(program: StudentProgram, grade: number): string | undefined {
  const [lo, hi] = PROGRAMS[program].grades;
  if (grade >= lo && grade <= hi) return undefined;
  return program === 'bright_start'
    ? `Bright Start is for Pre-K to Grade 3. For ${gradeLabel(grade)}, choose 1-on-1 tutoring.`
    : `1-on-1 tutoring is for grades 3–12. For ${gradeLabel(grade)}, choose Bright Start.`;
}

/** Why an age won't do, or undefined. Bright Start is for ages 3–8. */
export function ageProblem(age: number, program: StudentProgram = 'tutoring'): string | undefined {
  if (!Number.isInteger(age) || age < MIN_AGE || age > MAX_AGE) return `Please enter the student’s age in years (${MIN_AGE} to ${MAX_AGE}).`;
  const [lo, hi] = BRIGHT_START_AGES;
  if (program === 'bright_start' && (age < lo || age > hi)) return `Bright Start is for children aged ${lo} to ${hi}. For a ${age}-year-old, choose 1-on-1 tutoring.`;
  return undefined;
}

/** "Bright Start · Kindergarten · age 5", the student's level in one line. */
export function levelText(student: { program?: StudentProgram; grade?: number; age?: number }): string {
  return [student.program === 'bright_start' ? 'Bright Start' : undefined, gradeText(student.grade), student.age ? `age ${student.age}` : undefined].filter(Boolean).join(' · ');
}
