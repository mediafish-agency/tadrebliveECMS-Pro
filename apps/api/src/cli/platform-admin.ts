/**
 * node --env-file=.env dist/cli/platform-admin.js create --email a@b.c --name "Admin" [--password …]
 * Creates the platform admin, or resets the password of an existing one (all its sessions are revoked).
 *
 * node --env-file=.env dist/cli/platform-admin.js reset-totp --email a@b.c
 * The last resort of «التحقق بخطوتين» (A4): turns the member's TOTP off (secret, recovery codes) and revokes every
 * session, for an owner who lost both the device and the recovery codes with no other owner to reset it in the console.
 * Audited in platform_audit (`staff.totp_reset`, `by: 'cli'`). The member signs in with the password and enrols again.
 */
import { parseArgs } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { generatePassword, hashPassword } from '../auth/password.js';
import { migratePlatform } from '../db/migrator.js';
import { platformDb } from '../db/platform-db.js';
import { platformAdmins, platformSessions } from '../db/platform.schema.js';
import { resetTotpByEmail } from '../auth/totp.service.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'platform-admin.js create --email <email> --name <name> [--password <pw>] | reset-totp --email <email>';

runCli(USAGE, async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' } },
  });
  const command = positionals[0] === 'create-admin' ? 'create' : positionals[0];
  if (command !== 'create' && command !== 'reset-totp') throw new UsageError(`unknown command '${positionals[0] ?? ''}'`);
  const email = values.email?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UsageError('--email is required and must be valid');
  if (command === 'reset-totp') return resetTotp(email);
  if (!values.name?.trim()) throw new UsageError('--name is required');
  if (values.password !== undefined && values.password.length < 8) throw new UsageError('--password must be at least 8 characters');
  const password = values.password ?? generatePassword(14);

  await migratePlatform();
  const db = platformDb();
  const passwordHash = await hashPassword(password);
  const [existing] = await db.select({ id: platformAdmins.id }).from(platformAdmins).where(sql`lower(${platformAdmins.email}) = ${email}`).limit(1);
  if (existing) {
    await db.update(platformAdmins)
      .set({ name: values.name.trim(), passwordHash, active: true, failedLogins: 0, lockedUntil: null, tokenVersion: sql`${platformAdmins.tokenVersion} + 1` })
      .where(eq(platformAdmins.id, existing.id));
    await db.update(platformSessions).set({ revokedAt: new Date() }).where(eq(platformSessions.adminId, existing.id));
    console.log(`platform admin ${email} updated (password reset)`);
  } else {
    await db.insert(platformAdmins).values({ email, name: values.name.trim(), passwordHash });
    console.log(`platform admin ${email} created`);
  }
  console.log(`  password: ${password}`);
  return 0;
});

async function resetTotp(email: string): Promise<number> {
  const r = await resetTotpByEmail(platformDb(), email);
  if (!r) throw new UsageError(`no platform admin with the email ${email}`);
  console.log(`platform admin ${email}: two-step verification reset (${r.wasEnabled ? 'it was on' : 'it was off'}); every session revoked`);
  return 0;
}
