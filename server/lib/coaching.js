import { randomInt } from 'node:crypto';

// No 0/O, 1/I/L: the code is read aloud at the gym and typed on a phone.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const DAY_MS = 86_400_000;

export const generateInviteCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

export const normalizeInviteCode = code => String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');

export const activeCoachingOfStudent = (db, studentId) =>
  db.coaching.findFirst({ where: { studentId, endedAt: null }, include: { trainer: true } });

/** The active link between this trainer and student, or null. Every trainer endpoint goes through this. */
export const activeCoachingFor = (db, trainerId, studentId) =>
  db.coaching.findFirst({ where: { trainerId, studentId, endedAt: null } });

/** Workout counts from the student's synced document, for the trainer's list. */
export function studentActivity(data, now = new Date()) {
  const dates = (Array.isArray(data?.sessions) ? data.sessions : [])
    .map(session => new Date(session.date))
    .filter(date => !Number.isNaN(date.getTime()));
  const since = days => dates.filter(date => now - date <= days * DAY_MS).length;
  const last = dates.length ? new Date(Math.max(...dates)) : null;
  return { lastWorkoutAt: last?.toISOString() ?? null, workouts7d: since(7), workouts28d: since(28) };
}

export const publicWorkout = workout => ({
  id: workout.id, sourceWorkoutId: workout.sourceWorkoutId, name: workout.name, items: workout.items, position: workout.position,
});

export const notesMap = notes => Object.fromEntries(notes.map(note => [note.exerciseId, note.text]));
