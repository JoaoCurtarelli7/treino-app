import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';

const { app, inject, register, cleanup } = createTestApp();

before(() => app.ready());
after(cleanup);

const ITEMS = [
  { exerciseId: 'bench', sets: 4, reps: '6–8', rest: 150 },
  { exerciseId: 'db:Butterfly', sets: 3, reps: '12', rest: 60, exercise: { name: 'Voador', group: 'chest', imageId: 'Butterfly' } },
];

async function trainer() {
  const account = await register({ name: 'Personal' });
  const enabled = await inject({ method: 'POST', url: '/api/coach/enable', cookies: account.cookies });
  return { ...account, code: enabled.json().inviteCode };
}

async function linkedPair() {
  const coach = await trainer();
  const student = await register({ name: 'Aluno' });
  const joined = await inject({ method: 'POST', url: '/api/coaching/join', cookies: student.cookies, payload: { code: coach.code.toLowerCase() } });
  assert.equal(joined.statusCode, 200);
  return { coach, student };
}

const sendWorkout = (coach, studentId, sourceId = 'w-a', name = 'Peito', items = ITEMS) =>
  inject({ method: 'PUT', url: `/api/coach/students/${studentId}/workouts/${sourceId}`, cookies: coach.cookies, payload: { name, items } });

test('enabling trainer mode is idempotent and yields a readable 6-char code', async () => {
  const coach = await trainer();
  assert.match(coach.code, /^[A-HJ-NP-Z2-9]{6}$/);
  const again = await inject({ method: 'POST', url: '/api/coach/enable', cookies: coach.cookies });
  assert.equal(again.json().inviteCode, coach.code);
  const me = await inject({ url: '/api/auth/me', cookies: coach.cookies });
  assert.equal(me.json().user.isTrainer, true);
});

test('rotating the code invalidates the old one', async () => {
  const coach = await trainer();
  const rotated = (await inject({ method: 'POST', url: '/api/coach/invite-code', cookies: coach.cookies })).json().inviteCode;
  assert.notEqual(rotated, coach.code);
  const student = await register();
  const old = await inject({ method: 'POST', url: '/api/coaching/join', cookies: student.cookies, payload: { code: coach.code } });
  assert.equal(old.statusCode, 404);
});

test('join rejects unknown codes, self-coaching and a second trainer, and is idempotent for the same one', async () => {
  const { coach, student } = await linkedPair();
  const unknown = await register();
  assert.equal((await inject({ method: 'POST', url: '/api/coaching/join', cookies: unknown.cookies, payload: { code: 'ZZZZZZ' } })).statusCode, 404);
  assert.equal((await inject({ method: 'POST', url: '/api/coaching/join', cookies: coach.cookies, payload: { code: coach.code } })).statusCode, 400);

  const again = await inject({ method: 'POST', url: '/api/coaching/join', cookies: student.cookies, payload: { code: coach.code } });
  assert.equal(again.statusCode, 200);

  const other = await trainer();
  const second = await inject({ method: 'POST', url: '/api/coaching/join', cookies: student.cookies, payload: { code: other.code } });
  assert.equal(second.statusCode, 409);
});

test('trainer sees students with activity and anamnesis-based frequency', async () => {
  const { coach, student } = await linkedPair();
  await inject({ method: 'PUT', url: '/api/coaching/anamnesis', cookies: student.cookies, payload: { goal: 'hypertrophy', daysPerWeek: 3, limitations: 'ombro direito' } });
  await inject({
    method: 'PUT', url: '/api/data', cookies: student.cookies,
    payload: { data: { sessions: [{ id: 's', date: new Date().toISOString(), exercises: [] }] }, baseRevision: 0 },
  });
  const list = (await inject({ url: '/api/coach/students', cookies: coach.cookies })).json().students;
  assert.equal(list.length, 1);
  assert.equal(list[0].id, student.user.id);
  assert.equal(list[0].daysPerWeek, 3);
  assert.equal(list[0].workouts7d, 1);

  const detail = (await inject({ url: `/api/coach/students/${student.user.id}`, cookies: coach.cookies })).json();
  assert.equal(detail.anamnesis.limitations, 'ombro direito');
  assert.equal(detail.data.sessions.length, 1);
});

test('assigned workouts and notes reach the student; resending updates instead of duplicating', async () => {
  const { coach, student } = await linkedPair();
  assert.equal((await sendWorkout(coach, student.user.id)).statusCode, 200);
  assert.equal((await sendWorkout(coach, student.user.id, 'w-a', 'Peito v2', ITEMS.slice(0, 1))).statusCode, 200);
  await inject({ method: 'PUT', url: `/api/coach/students/${student.user.id}/notes/${encodeURIComponent('db:Butterfly')}`, cookies: coach.cookies, payload: { text: ' Segura 1s no fim ' } });

  const { coaching } = (await inject({ url: '/api/coaching', cookies: student.cookies })).json();
  assert.equal(coaching.trainer.name, 'Personal');
  assert.equal(coaching.workouts.length, 1);
  assert.equal(coaching.workouts[0].name, 'Peito v2');
  assert.deepEqual(coaching.notes, { 'db:Butterfly': 'Segura 1s no fim' });

  await inject({ method: 'PUT', url: `/api/coach/students/${student.user.id}/notes/${encodeURIComponent('db:Butterfly')}`, cookies: coach.cookies, payload: { text: '' } });
  await inject({ method: 'DELETE', url: `/api/coach/students/${student.user.id}/workouts/w-a`, cookies: coach.cookies });
  const after = (await inject({ url: '/api/coaching', cookies: student.cookies })).json().coaching;
  assert.deepEqual(after.workouts, []);
  assert.deepEqual(after.notes, {});
});

test('workout payloads are validated', async () => {
  const { coach, student } = await linkedPair();
  const bad = await sendWorkout(coach, student.user.id, 'w-x', 'X', [{ exerciseId: 'bench', sets: 99, reps: '8', rest: 60 }]);
  assert.equal(bad.statusCode, 400);
  // Unknown fields are stripped by the schema (Fastify's removeAdditional), never stored.
  const extra = await sendWorkout(coach, student.user.id, 'w-x', 'X', [{ ...ITEMS[0], hack: true }]);
  assert.equal(extra.statusCode, 200);
  assert.equal('hack' in extra.json().workout.items[0], false);
});

test('a trainer cannot touch someone else\'s student, and a student cannot act as trainer', async () => {
  const { coach, student } = await linkedPair();
  const intruder = await trainer();
  const id = student.user.id;
  for (const request of [
    { url: `/api/coach/students/${id}` },
    { method: 'PUT', url: `/api/coach/students/${id}/workouts/w`, payload: { name: 'x', items: [] } },
    { method: 'PUT', url: `/api/coach/students/${id}/notes/bench`, payload: { text: 'x' } },
    { method: 'DELETE', url: `/api/coach/students/${id}` },
  ]) {
    const response = await inject({ ...request, cookies: intruder.cookies });
    assert.equal(response.statusCode, 404, `${request.method ?? 'GET'} ${request.url}`);
  }
  assert.equal((await inject({ url: '/api/coach/students', cookies: student.cookies })).statusCode, 403);
  assert.equal((await inject({ url: `/api/coach/students/${coach.user.id}`, cookies: student.cookies })).statusCode, 403);
  assert.equal((await inject({ url: '/api/coach/students/not-a-uuid', cookies: coach.cookies })).statusCode, 400);
});

test('ending the link from either side cuts the trainer off', async () => {
  const first = await linkedPair();
  await inject({ method: 'DELETE', url: '/api/coaching', cookies: first.student.cookies });
  assert.equal((await inject({ url: `/api/coach/students/${first.student.user.id}`, cookies: first.coach.cookies })).statusCode, 404);
  assert.deepEqual((await inject({ url: '/api/coaching', cookies: first.student.cookies })).json(), { coaching: null });

  const second = await linkedPair();
  await inject({ method: 'DELETE', url: `/api/coach/students/${second.student.user.id}`, cookies: second.coach.cookies });
  assert.deepEqual((await inject({ url: '/api/coaching', cookies: second.student.cookies })).json(), { coaching: null });
  assert.equal((await inject({ url: '/api/coach/students', cookies: second.coach.cookies })).json().students.length, 0);
});

test('anamnesis is validated and private to the student until linked', async () => {
  const student = await register();
  const bad = await inject({ method: 'PUT', url: '/api/coaching/anamnesis', cookies: student.cookies, payload: { goal: 'nope' } });
  assert.equal(bad.statusCode, 400);
  const ok = await inject({ method: 'PUT', url: '/api/coaching/anamnesis', cookies: student.cookies, payload: { experience: 'beginner', daysPerWeek: 4 } });
  assert.equal(ok.json().anamnesis.daysPerWeek, 4);
  const outsider = await trainer();
  assert.equal((await inject({ url: `/api/coach/students/${student.user.id}`, cookies: outsider.cookies })).statusCode, 404);
});

test('deleting a trainer account removes the links and assigned workouts', async () => {
  const { coach, student } = await linkedPair();
  await sendWorkout(coach, student.user.id);
  await inject({ method: 'DELETE', url: '/api/account', cookies: coach.cookies, payload: { password: 'senha-forte-123' } });
  assert.deepEqual((await inject({ url: '/api/coaching', cookies: student.cookies })).json(), { coaching: null });
});
