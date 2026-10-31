/**
 * The offline PIN (docs/DESKTOP-OFFLINE-PLAN.md §5). Set online: by the staff member (with their password), or set or cleared by whoever
 * manages the center's PCs, never an owner's by anyone but that owner or another owner. Only a scrypt key is stored, in a table of its own so no
 * user read carries it. Four to six digits are weak against whoever holds the decrypted file: this says who is working, it does not protect the data.
 *   Stored: `scrypt$N$r$p$<salt, base64>$<key, base64>`: the parameters travel with it, so the Rust side reads them and they can change.
 *   On a PC's snapshot: the same with `<check>` for `<key>` (snapshotVerifier): enough to check a PIN with no connection, not enough to act for
 *   someone without guessing their PIN. With the key derived from the PIN, the app signs each operation (opProof), so the server can tell the PIN
 *   was entered: it only compares an HMAC, so a client can make it burn no scrypt.
 */
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { OFFLINE_ERRORS, OFFLINE_PIN_RE, type OfflineStaffRow } from '@ecms/shared';
import { verifyPassword } from '../../auth/password.js';
import { tableError } from '../../core/http/errors.js';
import { currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { auditLog, staffPins, users } from '../../db/tenant.schema.js';
import { ownerIdsAmong, ownerOnlyError } from '../users/owners.js';

const N = 32_768;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;
/** room for N = 2^15 (128 × N × r = 32 MiB) and a raised N on a later release */
const MAX_MEM = 256 * 1024 * 1024;

const derive = (pin: string, salt: Buffer, o: ScryptOptions, len: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(pin, salt, len, o, (e, key) => (e ? reject(e) : resolve(key)));
  });

export async function pinVerifier(pin: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const key = await derive(pin, salt, { N, r: R, p: P, maxmem: MAX_MEM }, KEY_LEN);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function checkPin(pin: string, verifier: string): Promise<boolean> {
  const [kind, n, r, p, salt, key] = verifier.split('$');
  if (kind !== 'scrypt' || !n || !r || !p || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await derive(pin, Buffer.from(salt, 'base64'), { N: Number(n), r: Number(r), p: Number(p), maxmem: MAX_MEM }, want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

const checkOf = (key: Buffer): string => createHash('sha256').update('ecms-offline-pin-check:').update(key).digest('base64');

/** What a PC's snapshot carries for a stored verifier: never the key. */
export function snapshotVerifier(verifier: string): string {
  const parts = verifier.split('$');
  parts[5] = checkOf(Buffer.from(parts[5] ?? '', 'base64'));
  return parts.join('$');
}

/** The key of a PIN, from either form of the verifier: what the app does when someone signs in. Null when the PIN is wrong. */
export async function pinKey(pin: string, verifier: string): Promise<Buffer | null> {
  const [kind, n, r, p, salt, last] = verifier.split('$');
  if (kind !== 'scrypt' || !n || !r || !p || !salt || !last) return null;
  const key = await derive(pin, Buffer.from(salt, 'base64'), { N: Number(n), r: Number(r), p: Number(p), maxmem: MAX_MEM }, KEY_LEN);
  const want = Buffer.from(last, 'base64');
  const got = want.equals(Buffer.from(checkOf(key), 'base64')) ? want : key;
  return got.length === want.length && timingSafeEqual(got, want) ? key : null;
}

/** HMAC-SHA256 with the PIN's key over the operation's id and its hash (ops.ts opHash). */
export const opProof = (key: Buffer, opId: string, hash: string): string => createHmac('sha256', key).update(`ecms-offline-op:v1:${opId}:${hash}`).digest('base64');

/** Is this the proof of the stored verifier's staff member? */
export function proofMatches(verifier: string, opId: string, hash: string, proof: string): boolean {
  const key = verifier.split('$')[5];
  if (!key) return false;
  const want = Buffer.from(opProof(Buffer.from(key, 'base64'), opId, hash), 'base64');
  const got = Buffer.from(proof, 'base64');
  return got.length === want.length && timingSafeEqual(got, want);
}

async function write(userId: number, pin: string, by: number, ip: string | null): Promise<void> {
  if (!OFFLINE_PIN_RE.test(pin)) throw tableError(OFFLINE_ERRORS, 'offline_pin_invalid');
  const verifier = await pinVerifier(pin);
  await runInTx(async (tx) => {
    await tx.insert(staffPins).values({ userId, verifier, setBy: by })
      .onConflictDoUpdate({ target: staffPins.userId, set: { verifier, setBy: by, setAt: sql`now()` } });
    // never the PIN or its verifier
    await tx.insert(auditLog).values({ userId: by, model: 'staff-pin', recordId: userId, action: 'update', ip, changes: { pin: 'set' } });
  });
}

/** PUT API.offline.myPin: the staff member's own, confirmed with their password (a screen left signed in is not enough). */
export async function setMyPin(pin: string, currentPassword: string, ip: string | null): Promise<void> {
  const me = currentUser();
  const [u] = await tdb().select({ hash: users.passwordHash }).from(users).where(eq(users.id, me.id)).limit(1);
  if (!u?.hash || !(await verifyPassword(currentPassword, u.hash))) throw tableError(OFFLINE_ERRORS, 'offline_password_wrong');
  await write(me.id, pin, me.id, ip);
}

/** The rule of users.service.ts for a password: a PIN signs work in someone's name, so an owner's is out of a non-owner's reach. */
async function assertStaff(userId: number): Promise<void> {
  const [u] = await tdb().select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw tableError(OFFLINE_ERRORS, 'offline_staff_not_found');
  const me = currentUser();
  if (userId !== me.id && !me.isOwner && (await ownerIdsAmong(tdb(), [userId])).length) throw ownerOnlyError();
}

/** PUT API.offline.staffPin(id) (pc:manage). */
export async function setStaffPin(userId: number, pin: string, ip: string | null): Promise<void> {
  await assertStaff(userId);
  await write(userId, pin, currentUser().id, ip);
}

/** DELETE API.offline.staffPin(id) (pc:manage): gone from each PC at its next snapshot. */
export async function clearStaffPin(userId: number, ip: string | null): Promise<void> {
  await assertStaff(userId);
  const by = currentUser().id;
  await runInTx(async (tx) => {
    const gone = await tx.delete(staffPins).where(eq(staffPins.userId, userId)).returning({ userId: staffPins.userId });
    if (gone.length) await tx.insert(auditLog).values({ userId: by, model: 'staff-pin', recordId: userId, action: 'delete', ip, changes: { pin: 'cleared' } });
  });
}

/** GET API.offline.staff (pc:manage): the active staff, and who has a PIN. */
export async function listStaffPins(): Promise<OfflineStaffRow[]> {
  const r = await tdb()
    .select({ id: users.id, name: users.name, setAt: staffPins.setAt })
    .from(users).leftJoin(staffPins, eq(staffPins.userId, users.id))
    .where(eq(users.active, true)).orderBy(asc(users.name), asc(users.id));
  return r.map((u) => ({ id: u.id, name: u.name, hasPin: !!u.setAt, pinSetAt: u.setAt?.toISOString() ?? null }));
}
