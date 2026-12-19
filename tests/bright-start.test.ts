import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { gradeLabel, levelText } from '../shared/grades.ts';
import type { PublicUser } from '../shared/types.ts';
import { Client, seedAdmin, startHarness, type Harness } from './helpers.ts';

const NY = 'America/New_York';
const week = [{ weekday: 1, start: '15:00', end: '18:00' }];
const parent = { name: 'Tigist Tadesse', email: 'tigist@example.com', phone: '+1-202-555-0100' };
const base = { city: 'Washington', state: 'DC', subjects: ['Math'], subjectHours: { Math: 1 }, availability: week, timezone: NY, parents: [parent] };

describe('Bright Start: younger learners sign up with their age', () => {
  let h: Harness;
  let admin: Client;
  let n = 0;
  const signup = (body: Record<string, unknown>, expect = 201) => {
    n += 1;
    return new Client(h).post<{ user: PublicUser; error: string }>('/api/auth/signup', { ...base, displayName: `Child ${n}`, email: `child${n}@example.com`, username: `child${n}`, password: 'child-pass-1', ...body }, expect);
  };

  before(async () => {
    h = await startHarness('2026-12-19T12:00:00Z');
    admin = new Client(h);
    const creds = await seedAdmin(h);
    await admin.login(creds.username, creds.password);
    await admin.put('/api/admin/settings', { timezone: NY });
  });
  after(() => h.close());

  it('signs up a 5-year-old in Kindergarten for Bright Start, without a school', async () => {
    const { user } = await signup({ displayName: 'Saba Girma', program: 'bright_start', grade: 0, age: 5 });
    assert.deepEqual([user.program, user.grade, user.age, user.schoolName], ['bright_start', 0, 5, undefined]);
    assert.equal(levelText(user), 'Bright Start · Kindergarten · age 5');
    const email = h.mailer.sent.find((e) => /New student/i.test(e.subject) && e.text.includes('Saba Girma'));
    assert.ok(email, 'the team hears about the sign-up');
    assert.match(email.text, /Program: Bright Start/);
    assert.match(email.text, /Grade: Kindergarten/);
    assert.match(email.text, /Age: 5/);
  });

  it('needs an age, and one that fits the program', async () => {
    assert.match((await signup({ program: 'bright_start', grade: 1 }, 400)).error, /Age is required/);
    assert.match((await signup({ program: 'bright_start', grade: 1, age: 10 }, 400)).error, /aged 3 to 8/);
    assert.match((await signup({ program: 'bright_start', grade: 1, age: 2 }, 400)).error, /3 to 25/);
    assert.match((await signup({ program: 'bright_start', grade: 7, age: 8 }, 400)).error, /Pre-K to Grade 3/);
    assert.match((await signup({ grade: 1, age: 6, schoolName: 'Wilson' }, 400)).error, /grades 3–12/);
    assert.match((await signup({ grade: 9, age: 14 }, 400)).error, /School name is required/);
  });

  it('keeps 1-on-1 tutoring as it was, now with the age', async () => {
    const { user } = await signup({ grade: 9, age: 14, schoolName: 'Wilson High School' });
    assert.deepEqual([user.program, user.grade, user.age], ['tutoring', 9, 14]);
  });

  it('labels Pre-K and Kindergarten', () => {
    assert.deepEqual([-1, 0, 3].map(gradeLabel), ['Pre-K', 'Kindergarten', 'Grade 3']);
  });
});
