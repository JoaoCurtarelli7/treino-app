import { randomBytes, createHash } from 'node:crypto';

// Random secrets that are handed to the user and stored only as SHA-256 (sessions, reset links).
export const createToken = () => randomBytes(32).toString('base64url');
export const hashToken = token => createHash('sha256').update(token).digest('hex');
