import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { isSecretName } from './redaction.ts';

const PREFIX = 'enc:v1:';
let cachedKey: Buffer | null = null;

/**
 * APIFORGE_ENCRYPTION_KEY wins. Otherwise a random key is created once in .apiforge/master.key
 * (git-ignored). Losing the key makes stored secrets unreadable, so back it up with the database.
 */
function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  const fromEnv = process.env.APIFORGE_ENCRYPTION_KEY;
  if (fromEnv) {
    const raw = /^[0-9a-f]{64}$/i.test(fromEnv) ? Buffer.from(fromEnv, 'hex') : Buffer.from(fromEnv, 'base64');
    if (raw.length !== 32) throw new Error('APIFORGE_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64).');
    return (cachedKey = raw);
  }
  const file = path.join(process.cwd(), '.apiforge', 'master.key');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    // 'wx' makes creation atomic, so two workers can never each write a different key.
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  } catch (err: any) {
    if (err.code !== 'EEXIST') throw err;
  }
  const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error('.apiforge/master.key is corrupt: expected 64 hex characters.');
  return (cachedKey = key);
}

export const isEncrypted = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(PREFIX);

export function encryptSecret(plain: string): string {
  if (!plain || isEncrypted(plain)) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Values without the prefix are returned untouched, so rows written before encryption still work. */
export function decryptSecret(value: string): string {
  if (!isEncrypted(value)) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    // Returning '' keeps the rest of the workspace usable when the key was lost or changed.
    console.error('[secrets] A stored secret could not be decrypted. Check APIFORGE_ENCRYPTION_KEY / .apiforge/master.key.');
    return '';
  }
}

const SECRET_AUTH_FIELDS = new Set([
  'token', 'password', 'value', 'secret', 'clientSecret', 'accessToken', 'refreshToken',
  'secretKey', 'sessionToken', 'consumerSecret', 'tokenSecret', 'privateKey',
]);

function mapAuth(auth: unknown, fn: (value: string) => string): any {
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return auth ?? {};
  return Object.fromEntries(
    Object.entries(auth).map(([k, v]) => [k, typeof v === 'string' && SECRET_AUTH_FIELDS.has(k) ? fn(v) : v])
  );
}

/** Pure `{{variable}}` references stay readable: they contain no secret themselves. */
const encryptLiteral = (v: string) => (/^\s*(?:(?:Bearer|Basic|Token)\s+)?\{\{[^}]+\}\}\s*$/i.test(v) ? v : encryptSecret(v));
export const encryptAuth = (auth: unknown) => mapAuth(auth, encryptLiteral);
export const decryptAuth = (auth: unknown) => mapAuth(auth, decryptSecret);

const mapRows = (rows: unknown, fn: (row: any) => any): any => (Array.isArray(rows) ? rows.map((r) => (typeof r?.value === 'string' ? fn(r) : r)) : rows ?? []);

/** Header and query rows whose name marks a credential, such as Authorization or api_key. */
export const encryptRows = (rows: unknown) => mapRows(rows, (r) => (isSecretName(String(r.key || '')) ? { ...r, value: encryptLiteral(r.value) } : r));
export const decryptRows = (rows: unknown) => mapRows(rows, (r) => ({ ...r, value: decryptSecret(r.value) }));
