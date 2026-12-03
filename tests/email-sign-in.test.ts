import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { PublicUser } from '../shared/types.ts';
import { Client, seedAdmin, startHarness, type Harness } from './helpers.ts';

const NY = 'America/New_York';

describe('signing in with an email address instead of the username', () => {
  let h: Harness;
  let mary: PublicUser;

  const signIn = async (username: string, password: string, as?: string) => {
    const res = await fetch(`${h.baseUrl}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-abugida-client': '1' }, body: JSON.stringify({ username, password, as }) });
    const body = (await res.json()) as { user?: PublicUser; error?: string };
    return { status: res.status, user: body.user, error: body.error };
  };

  before(async () => {
    h = await startHarness('2026-12-03T12:00:00Z');
    const admin = new Client(h);
    const creds = await seedAdmin(h);
    await admin.login(creds.username, creds.password);
    // Mary uses her mother's email; her mother has her own parent account with the same email.
    mary = (await admin.post<{ user: PublicUser }>('/api/admin/users', { role: 'student', username: 'mary.d', password: 'student-pass-1', displayName: 'Mary Daniel', grade: 8, parentEmails: 'lwam@example.com', timezone: NY, createMatchRequest: false }, 201)).user;
    await admin.post('/api/admin/users', { role: 'parent', username: 'mbpgdl', password: 'parent-pass-1', displayName: 'Lwam Tesfay', email: 'lwam@example.com', linkedStudentIds: [mary.id], timezone: NY }, 201);
    await admin.post('/api/admin/users', { role: 'mentor', username: 'sara', password: 'mentor-pass-1', displayName: 'Sara Bekele', email: 'sara@example.org', subjects: ['Math'], timezone: NY }, 201);
  });
  after(() => h.close());

  it('signs a parent in with their email, however it is typed', async () => {
    const res = await signIn('  Lwam@Example.com ', 'parent-pass-1', 'parent');
    assert.equal(res.status, 200);
    assert.deepEqual([res.user?.username, res.user?.role], ['mbpgdl', 'parent']);
  });

  it('still signs in with the username', async () => {
    assert.equal((await signIn('mbpgdl', 'parent-pass-1', 'parent')).user?.role, 'parent');
    assert.equal((await signIn('sara@example.org', 'mentor-pass-1', 'mentor')).user?.username, 'sara');
  });

  it("finds a student who uses a parent's email, on the Student tab, by the student's own password", async () => {
    const res = await signIn('lwam@example.com', 'student-pass-1', 'student');
    assert.deepEqual([res.status, res.user?.id], [200, mary.id]);
  });

  it('points to the right tab, and refuses a wrong password', async () => {
    const wrongTab = await signIn('lwam@example.com', 'parent-pass-1', 'student');
    assert.equal(wrongTab.status, 400);
    assert.match(wrongTab.error!, /This is a parent account/);
    const wrong = await signIn('lwam@example.com', 'not-the-password', 'parent');
    assert.equal(wrong.status, 401);
    assert.match(wrong.error!, /username \(or email\) and password do not match/);
  });

  it('keeps the team account to its username', async () => {
    assert.equal((await signIn('admin@example.org', 'admin-pass-123', 'admin')).status, 401);
    assert.equal((await signIn('admin', 'admin-pass-123', 'admin')).status, 200);
  });
});
