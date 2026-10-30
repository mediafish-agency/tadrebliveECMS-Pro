/**
 * «أجهزة الكمبيوتر» (D1; @ecms/shared desktop.ts, docs/CONTRACTS.md «Desktop D1»). The pattern of the kiosk pairing
 * (auth/mobile/kiosk-pairing.ts), for a machine instead of a user:
 *   - the owner or an admin makes a one-time code for a named PC with a profile: 8 Crockford characters (40 random bits), only
 *     its sha256 stored, 30 minutes, shown once, cancellable;
 *   - the app redeems it (public, 10 / min per address; every refusal the same 422 pc_code_invalid) and gets a device token:
 *     256 random bits, only its sha256 stored, shown once, kept by the app in Windows Credential Manager;
 *   - the app reports in with that token (last contact + version); a revoked or unknown token is 401 pc_revoked;
 *   - revoking ends the token at once and for good; a PC needs a new code, and gets a new number. No route deletes a row.
 * D1: nothing here gates anything else. No guard, no staff route and no page reads these tables.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, gt, isNull } from 'drizzle-orm';
import {
  PC_CODE_ALPHABET, PC_ERRORS, PC_LIMITS, type PcApprovalCreateRequest, type PcApprovalCreateResponse, type PcDeviceDto, type PcHeartbeatResponse,
  type PcListResponse, type PcRedeemResponse, type PcUpdateRequest,
} from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { currentUser, runInTx } from '../../core/tenancy/tenant-context.js';
import { auditLog, pcApprovals, pcDevices } from '../../db/tenant.schema.js';

export const pcCodeHash = (code: string): string => createHash('sha256').update(`ecms:pc-code:${code}`, 'utf8').digest('hex');
export const pcTokenHash = (token: string): string => createHash('sha256').update(`ecms:pc-token:${token}`, 'utf8').digest('hex');

/** 8 characters of the Crockford alphabet from 5 random bytes (40 bits, 5 per character). */
export function newPcCode(): string {
  let bits = 0n;
  for (const b of randomBytes(5)) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 7; i >= 0; i--) out += PC_CODE_ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return out;
}

export const newPcToken = (): string => `pcd_${randomBytes(32).toString('base64url')}`;

type PcRow = typeof pcDevices.$inferSelect;
const dto = (r: PcRow): PcDeviceDto => ({
  id: r.id,
  deviceNo: r.deviceNo,
  name: r.name,
  profile: r.profile,
  appVersion: r.appVersion,
  lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
  revokedAt: r.revokedAt?.toISOString() ?? null,
});

/** GET: every PC, the working ones first, newest first; and the codes still open. */
export async function listPcs(): Promise<PcListResponse> {
  return runInTx(async (tx) => {
    const rows = await tx.select().from(pcDevices).orderBy(asc(pcDevices.revokedAt), desc(pcDevices.deviceNo));
    const open = await tx
      .select({ id: pcApprovals.id, name: pcApprovals.name, profile: pcApprovals.profile, expiresAt: pcApprovals.expiresAt })
      .from(pcApprovals)
      .where(and(isNull(pcApprovals.usedAt), gt(pcApprovals.expiresAt, new Date())))
      .orderBy(desc(pcApprovals.createdAt));
    return { devices: rows.map(dto), approvals: open.map((a) => ({ ...a, expiresAt: a.expiresAt.toISOString() })) };
  });
}

/** POST approvals: the code is only in this answer. */
export async function createPcApproval(req: PcApprovalCreateRequest, ip: string | null): Promise<PcApprovalCreateResponse> {
  const actor = currentUser();
  const code = newPcCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PC_LIMITS.codeTtlMin * 60_000);
  const row = await runInTx(async (tx) => {
    const [open] = await tx.select({ n: count() }).from(pcApprovals).where(and(isNull(pcApprovals.usedAt), gt(pcApprovals.expiresAt, now)));
    if ((open?.n ?? 0) >= PC_LIMITS.openCodesMax) throw tableError(PC_ERRORS, 'pc_codes_full');
    const [a] = await tx
      .insert(pcApprovals)
      .values({ codeHash: pcCodeHash(code), name: req.name, profile: req.profile, createdBy: actor.id, expiresAt, createdAt: now })
      .returning({ id: pcApprovals.id });
    await tx.insert(auditLog).values({ userId: actor.id, model: 'pc-device', recordId: a!.id, action: 'create', ip, changes: { approvalCode: [null, 'created'], name: [null, req.name], profile: [null, req.profile] } });
    return a!;
  });
  return { id: row.id, name: req.name, profile: req.profile, expiresAt: expiresAt.toISOString(), code };
}

/** DELETE approvals/:id: an open code ends at once (204 even when it is already gone: used codes stay as a record). */
export async function cancelPcApproval(id: number, ip: string | null): Promise<void> {
  const actor = currentUser();
  await runInTx(async (tx) => {
    const gone = await tx.delete(pcApprovals).where(and(eq(pcApprovals.id, id), isNull(pcApprovals.usedAt))).returning({ id: pcApprovals.id });
    if (gone.length) await tx.insert(auditLog).values({ userId: actor.id, model: 'pc-device', recordId: id, action: 'update', ip, changes: { approvalCode: ['open', null] } });
  });
}

/** PATCH: the name and the profile. A revoked PC stays as it is (404: it is a record now). */
export async function updatePc(id: number, req: PcUpdateRequest, ip: string | null): Promise<PcDeviceDto> {
  const actor = currentUser();
  return runInTx(async (tx) => {
    const [before] = await tx.select().from(pcDevices).where(and(eq(pcDevices.id, id), isNull(pcDevices.revokedAt))).for('update').limit(1);
    if (!before) throw tableError(PC_ERRORS, 'pc_not_found');
    const [after] = await tx.update(pcDevices).set({ name: req.name ?? before.name, profile: req.profile ?? before.profile }).where(eq(pcDevices.id, id)).returning();
    const changes: Record<string, [unknown, unknown]> = {};
    if (after!.name !== before.name) changes['name'] = [before.name, after!.name];
    if (after!.profile !== before.profile) changes['profile'] = [before.profile, after!.profile];
    if (Object.keys(changes).length) await tx.insert(auditLog).values({ userId: actor.id, model: 'pc-device', recordId: id, action: 'update', ip, changes });
    return dto(after!);
  });
}

/** POST revoke: the token stops working for good; a second call changes nothing. */
export async function revokePc(id: number, ip: string | null): Promise<PcDeviceDto> {
  const actor = currentUser();
  return runInTx(async (tx) => {
    const [before] = await tx.select().from(pcDevices).where(eq(pcDevices.id, id)).for('update').limit(1);
    if (!before) throw tableError(PC_ERRORS, 'pc_not_found');
    if (before.revokedAt) return dto(before);
    const [after] = await tx.update(pcDevices).set({ revokedAt: new Date(), revokedBy: actor.id }).where(eq(pcDevices.id, id)).returning();
    await tx.insert(auditLog).values({ userId: actor.id, model: 'pc-device', recordId: id, action: 'update', ip, changes: { revoked: [false, true], deviceNo: [before.deviceNo, before.deviceNo] } });
    return dto(after!);
  });
}

/** POST redeem (public): one code, one PC. The row lock makes a double submit one device, and the second call a refusal. */
export async function redeemPcCode(code: string, appVersion: string, ip: string | null): Promise<PcRedeemResponse> {
  const token = newPcToken();
  const now = new Date();
  const out = await runInTx(async (tx) => {
    const [a] = await tx.select().from(pcApprovals).where(eq(pcApprovals.codeHash, pcCodeHash(code))).for('update').limit(1);
    if (!a || a.usedAt || a.expiresAt.getTime() <= now.getTime()) return null;
    const [d] = await tx
      .insert(pcDevices)
      .values({ name: a.name, profile: a.profile, tokenHash: pcTokenHash(token), appVersion, lastSeenAt: now, approvedBy: a.createdBy, createdAt: now })
      .returning();
    await tx.update(pcApprovals).set({ usedAt: now, deviceId: d!.id }).where(eq(pcApprovals.id, a.id));
    await tx.insert(auditLog).values({ userId: a.createdBy, model: 'pc-device', recordId: d!.id, action: 'create', ip, changes: { approved: [false, true], deviceNo: [null, d!.deviceNo], appVersion: [null, appVersion] } });
    return d!;
  });
  if (!out) throw tableError(PC_ERRORS, 'pc_code_invalid');
  return { deviceNo: out.deviceNo, name: out.name, profile: out.profile, token };
}

/** POST heartbeat (a device token): last contact and version. */
export async function pcHeartbeat(token: string | null, appVersion: string): Promise<PcHeartbeatResponse> {
  const row = token
    ? await runInTx(async (tx) => {
        const [d] = await tx
          .update(pcDevices)
          .set({ lastSeenAt: new Date(), appVersion })
          .where(and(eq(pcDevices.tokenHash, pcTokenHash(token)), isNull(pcDevices.revokedAt)))
          .returning();
        return d ?? null;
      })
    : null;
  if (!row) throw tableError(PC_ERRORS, 'pc_revoked');
  return { deviceNo: row.deviceNo, name: row.name, profile: row.profile };
}
