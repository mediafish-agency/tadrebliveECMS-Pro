/**
 * «الصورة الشخصية» over HTTP (avatar-world.ts: throw-away databases, the real guards, UsersModule + RegistryModule, a
 * temporary FILES_DIR): uploads and their files, the rules on parts, replace / remove, a storage failure, who may act
 * (self, user:update, owners, kiosk, the platform host), the subscription's modes, names on every path, the portal
 * consent (no teacher, no photo, self vs admin uploads, a relink), a deleted user's files, the admins' notification and
 * the engine's many2one avatar.
 */
import { vi } from 'vitest';

/** The public store's PUTs fail from the (after + 1)-th on while `on` (a bucket outage mid-upload). */
const storageFault = vi.hoisted(() => ({ on: false, after: 0, seen: 0 }));
vi.mock('../../src/core/media/storage.js', async (orig) => {
  const m = await orig<typeof import('../../src/core/media/storage.js')>();
  const { ServiceUnavailableException } = await import('@nestjs/common');
  return {
    ...m,
    putPublicMediaFile: async (rel: string, bytes: Buffer) => {
      if (storageFault.on && ++storageFault.seen > storageFault.after) throw new ServiceUnavailableException({ code: 'media_storage_unavailable' });
      return m.putPublicMediaFile(rel, bytes);
    },
  };
});

import { openWorld, type StaffKey, type World } from './avatar-world.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { API, AVATAR_PATH_RE, type MyProfile, type SessionUser } from '@ecms/shared';
import { invalidateUserCache } from '../../src/auth/user-cache.js';
import { png, webpVp8, webpVp8l } from '../helpers/images.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const ANIMATED = readFileSync(fileURLToPath(new URL('../media/fixtures/anim.webp', import.meta.url)));
const parts = (a = webpVp8(256, 256), b = webpVp8(64, 64)) => ({ v256: a, v64: b });
const tok = (u: StaffKey) => w.staff(u);
const profileOf = (r: { json: Record<string, unknown> | null }) => r.json as unknown as MyProfile;
const upload = async (u: StaffKey, files: Record<string, Buffer> = parts(), o: { access?: 'full' | 'read_only' | 'billing_only'; fields?: Record<string, string> } = {}) =>
  w.call('PUT', API.me.avatar, { token: await tok(u), files, ...o });
const adminUpload = async (actor: StaffKey, target: StaffKey, o: { access?: 'full' | 'read_only' | 'billing_only' } = {}) =>
  w.call('PUT', API.users.avatar(w.users[target]), { token: await tok(actor), files: parts(), ...o });
const row = async (u: StaffKey) => (await w.db.execute(sql`select name, avatar_path as path, avatar_portal_consent_at as "at", avatar_portal_consent_by as "by", teacher_id as "teacherId"
  from users where id = ${w.users[u]}`)).rows[0] as { name: string; path: string | null; at: Date | null; by: number | null; teacherId: number | null };
const filesOf = (path: string | null | undefined) => (path ? [path.slice('/files/'.length), path.slice('/files/'.length).replace('-256.webp', '-64.webp')].sort() : []);
const reset = async () => {
  for (const u of Object.keys(w.users) as StaffKey[]) {
    await w.call('DELETE', API.users.avatar(w.users[u]), { token: await tok('owner') });
    await w.db.execute(sql`update users set name = ${`موظف ${u}`} where id = ${w.users[u]}`);
  }
  // the names were set behind the API's back: the cached principals forget theirs
  invalidateUserCache(1);
  await w.db.execute(sql`update users set teacher_id = ${w.teacherId} where id = ${w.users.teacher}`);
  await w.db.execute(sql`update users set teacher_id = null where id <> ${w.users.teacher}`);
};

describe.skipIf(!w.up)('«الصورة الشخصية»: uploads and files', () => {
  beforeEach(async () => {
    storageFault.on = false;
    await reset();
  });

  it('an upload stores both files; the profile and /api/auth/me carry the path; the audit row never the path', async () => {
    const r = await upload('secretary');
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const p = profileOf(r);
    expect(p.avatar).toMatch(AVATAR_PATH_RE);
    expect(p.avatar!.startsWith('/files/t1/u/')).toBe(true);
    expect(w.stored()).toEqual(filesOf(p.avatar));
    expect(readFileSync(`${w.files}/${filesOf(p.avatar)[0]}`).subarray(0, 4).toString('latin1')).toBe('RIFF');
    const me = await w.call('GET', API.auth.me, { token: await tok('secretary') });
    expect((me.json as unknown as SessionUser).avatar).toBe(p.avatar);
    const audits = (await w.db.execute(sql`select changes from audit_log where model = 'user' and record_id = ${w.users.secretary} order by id desc limit 1`)).rows as { changes: unknown }[];
    expect(audits[0]!.changes).toEqual({ avatar: [false, true] });
    expect(JSON.stringify(audits)).not.toContain('/files/');
  });

  it('wrong type, wrong size, not square, animated, a missing part, an extra part or field → 422 avatar_invalid; over 100 KB → 413', async () => {
    const bad: [string, Record<string, Buffer>, Record<string, string>?][] = [
      ['png', parts(png(256, 256), webpVp8(64, 64))],
      ['lossless ok type but 255', parts(webpVp8l(255, 255), webpVp8(64, 64))],
      ['not square', parts(webpVp8(256, 200), webpVp8(64, 64))],
      ['64 at 256', parts(webpVp8(64, 64), webpVp8(64, 64))],
      ['animated', parts(ANIMATED, webpVp8(64, 64))],
      ['text', parts(Buffer.from('RIFF....WEBPVP8 not an image'), webpVp8(64, 64))],
      ['missing 64', { v256: webpVp8(256, 256) }],
      ['missing both', {}],
      ['extra file', { ...parts(), v128: webpVp8(128, 128) }],
      ['extra field', parts(), { meta: '{}' }],
    ];
    for (const [name, files, fields] of bad) {
      const r = await upload('secretary', files, { fields });
      expect([r.status, r.code], name).toEqual([422, 'avatar_invalid']);
    }
    const big = await upload('secretary', parts(Buffer.concat([webpVp8(256, 256), Buffer.alloc(101 * 1024)])));
    expect([big.status, big.code]).toEqual([413, 'avatar_too_large']);
    expect(w.stored()).toEqual([]);
    expect((await row('secretary')).path).toBeNull();
  });

  it('a replace deletes the old files; a delete removes the files and the consent', async () => {
    const first = profileOf(await upload('teacher')).avatar;
    const second = profileOf(await upload('teacher')).avatar;
    expect(second).not.toBe(first);
    expect(w.stored()).toEqual(filesOf(second));
    expect((await w.call('PATCH', API.me.profile, { token: await tok('teacher'), body: { portalPhotoConsent: true } })).status).toBe(200);
    const del = await w.call('DELETE', API.me.avatar, { token: await tok('teacher') });
    expect(del.status).toBe(200);
    expect(profileOf(del)).toMatchObject({ avatar: null, portalPhoto: null });
    expect(w.stored()).toEqual([]);
    expect(await row('teacher')).toMatchObject({ path: null, at: null, by: null });
    // again: nothing to remove, still 200
    expect((await w.call('DELETE', API.me.avatar, { token: await tok('teacher') })).status).toBe(200);
  });

  it('a storage failure (the second file) leaves no orphan file and no row change', async () => {
    const before = profileOf(await upload('secretary')).avatar;
    storageFault.on = true;
    storageFault.after = 1;
    storageFault.seen = 0;
    const r = await upload('secretary');
    storageFault.on = false;
    expect([r.status, r.code]).toEqual([503, 'media_storage_unavailable']);
    expect(w.stored()).toEqual(filesOf(before));
    expect((await row('secretary')).path).toBe(before);
  });
});

describe.skipIf(!w.up)('«الصورة الشخصية»: who may act, and when', () => {
  beforeEach(reset);

  it('an admin with user:update sets, reads and removes another user\'s photo; without it 403', async () => {
    const r = await adminUpload('admin', 'secretary');
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(profileOf(r)).toMatchObject({ id: w.users.secretary, avatar: expect.stringMatching(AVATAR_PATH_RE) });
    expect((await w.call('GET', API.users.avatar(w.users.secretary), { token: await tok('admin') })).status).toBe(200);
    expect((await w.call('DELETE', API.users.avatar(w.users.secretary), { token: await tok('admin') })).status).toBe(200);
    expect(w.stored()).toEqual([]);
    for (const [m, files] of [['GET', undefined], ['PUT', parts()], ['DELETE', undefined]] as const) {
      const denied = await w.call(m, API.users.avatar(w.users.teacher), { token: await tok('secretary'), files });
      expect(denied.status, m).toBe(403);
    }
    const consent = await w.call('PUT', API.users.avatarConsent(w.users.teacher), { token: await tok('secretary'), body: { consent: true } });
    expect(consent.status).toBe(403);
  });

  it('an owner\'s photo: owners only (403 owner_only for an admin); another owner may', async () => {
    expect((await adminUpload('admin', 'owner')).code).toBe('owner_only');
    expect((await w.call('DELETE', API.users.avatar(w.users.owner), { token: await tok('admin') })).code).toBe('owner_only');
    expect((await w.call('PUT', API.users.avatarConsent(w.users.owner), { token: await tok('admin'), body: { consent: false } })).code).toBe('owner_only');
    expect(w.stored()).toEqual([]);
    expect((await adminUpload('owner2', 'owner')).status).toBe(200);
    // the owner's own photo through «إعداداتي»
    expect((await upload('owner')).status).toBe(200);
  });

  it('read_only: an upload 402, the delete / the rename / the consent 200; billing_only: 402 everywhere', async () => {
    const path = profileOf(await upload('teacher')).avatar;
    const ro = { access: 'read_only' as const };
    const up = await upload('teacher', parts(), ro);
    expect([up.status, up.code]).toEqual([402, 'subscription_read_only']);
    expect((await adminUpload('admin', 'secretary', ro)).status).toBe(402);
    expect((await w.call('PATCH', API.me.profile, { token: await tok('teacher'), body: { name: 'سمير علي', portalPhotoConsent: true }, ...ro })).status).toBe(200);
    expect((await w.call('PUT', API.users.avatarConsent(w.users.teacher), { token: await tok('admin'), body: { consent: false }, ...ro })).status).toBe(200);
    expect((await w.call('DELETE', API.me.avatar, { token: await tok('teacher'), ...ro })).status).toBe(200);
    expect(w.stored()).toEqual([]);
    expect(path).toMatch(AVATAR_PATH_RE);
    const bo = { access: 'billing_only' as const };
    for (const [m, p, files] of [['GET', API.me.profile, undefined], ['PUT', API.me.avatar, parts()], ['DELETE', API.me.avatar, undefined]] as const) {
      const r = await w.call(m, p, { token: await tok('teacher'), files, ...bo });
      expect([r.status, r.code], `${m} ${p}`).toEqual([402, 'subscription_billing_only']);
    }
  });

  it('the platform host answers 404; a kiosk account 403', async () => {
    const r = await w.call('GET', API.me.profile, { token: await tok('secretary'), host: 'platform' });
    expect(r.status).toBe(404);
    for (const [m, p, files] of [['GET', API.me.profile, undefined], ['PUT', API.me.avatar, parts()], ['DELETE', API.me.avatar, undefined]] as const) {
      const k = await w.call(m, p, { token: await tok('kiosk'), files });
      expect([k.status, k.code], `${m} ${p}`).toEqual([403, 'forbidden']);
    }
    expect((await w.call('PATCH', API.me.profile, { token: await tok('kiosk'), body: { name: 'جهاز الباب' } })).status).toBe(403);
    expect(w.stored()).toEqual([]);
  });
});

describe.skipIf(!w.up)('«الصورة الشخصية»: names', () => {
  beforeEach(reset);

  it('«إعداداتي»: empty, 1 character, 121 characters and bidi / zero-width input refused; spaces collapsed; audited', async () => {
    const t = await tok('secretary');
    const rlo = String.fromCharCode(0x202e);
    const zw = String.fromCharCode(0x200b);
    for (const name of ['', ' ', 'م', 'ب'.repeat(121), `هالة${rlo}سمير`, `هالة${zw} سمير`, '12']) {
      const r = await w.call('PATCH', API.me.profile, { token: t, body: { name } });
      expect([r.status, r.code], JSON.stringify(name)).toEqual([422, 'name_invalid']);
    }
    const ok = await w.call('PATCH', API.me.profile, { token: t, body: { name: '  هالة   سمير\t' } });
    expect(ok.status).toBe(200);
    expect(profileOf(ok).name).toBe('هالة سمير');
    const audit = (await w.db.execute(sql`select changes from audit_log where model = 'user' and record_id = ${w.users.secretary} order by id desc limit 1`)).rows[0] as { changes: unknown };
    expect(audit.changes).toEqual({ name: ['موظف secretary', 'هالة سمير'] });
    await w.db.execute(sql`update users set name = 'موظف secretary' where id = ${w.users.secretary}`);
  });

  it('after a rename /api/auth/me and the engine\'s many2one show the new name (the cache invalidated), with the avatar', async () => {
    const t = await tok('teacher');
    expect((await w.call('GET', API.auth.me, { token: t })).json?.['name']).toBe('موظف teacher');
    const path = profileOf(await upload('teacher')).avatar;
    expect((await w.call('PATCH', API.me.profile, { token: t, body: { name: 'أ. سمير علي' } })).status).toBe(200);
    expect((await w.call('GET', API.auth.me, { token: t })).json?.['name']).toBe('أ. سمير علي');
    // the change log: «المستخدم» as a many2one with its avatar (one lookup per row, as its display)
    const log = await w.call('POST', API.search('audit-log'), { token: await tok('admin'), body: { fields: ['userId', 'model'], domain: [['userId', '=', w.users.teacher]], limit: 5 } });
    expect(log.status, JSON.stringify(log.json)).toBe(200);
    const records = (log.json as { records: { userId: { id: number; display: string; avatar?: string | null } }[] }).records;
    expect(records.length).toBeGreaterThan(0);
    expect(records[0]!.userId).toEqual({ id: w.users.teacher, display: 'أ. سمير علي', avatar: path });
    // a model without an avatar keeps the plain {id, display}
    const t1 = await w.call('POST', API.search('user'), { token: await tok('admin'), body: { fields: ['teacherId'], domain: [['id', '=', w.users.teacher]] } });
    expect((t1.json as { records: { teacherId: unknown }[] }).records[0]!.teacherId).toEqual({ id: w.teacherId, display: 'أ. سمير علي' });
    await w.db.execute(sql`update users set name = 'موظف teacher' where id = ${w.users.teacher}`);
  });

  it('the engine and POST /api/users normalize the name too (bidi refused, spaces collapsed)', async () => {
    const admin = await tok('admin');
    const rlo = String.fromCharCode(0x202e);
    const bad = await w.call('PATCH', API.record('user', w.users.secretary), { token: admin, body: { name: `ali${rlo}x` } });
    expect([bad.status, bad.code]).toEqual([422, 'name_invalid']);
    const ok = await w.call('PATCH', API.record('user', w.users.secretary), { token: admin, body: { name: '  منى   عادل ' } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await row('secretary')).name).toBe('منى عادل');
    const created = await w.call('POST', '/api/users', { token: admin, body: { name: `x${rlo}yz`, login: 'bidi-user' } });
    expect([created.status, created.code]).toEqual([422, 'name_invalid']);
    // the photo is never written through the engine (avatarPath is read-only: stripped)
    await w.call('PATCH', API.record('user', w.users.secretary), { token: admin, body: { avatarPath: `/files/t1/u/ab/${'ab'.repeat(32)}-256.webp` } });
    expect((await row('secretary')).path).toBeNull();
    await w.db.execute(sql`update users set name = 'موظف secretary' where id = ${w.users.secretary}`);
  });
});

describe.skipIf(!w.up)('«الصورة الشخصية»: the portal consent', () => {
  beforeEach(reset);

  const consent = async (u: StaffKey, on: boolean) => w.call('PATCH', API.me.profile, { token: await tok(u), body: { portalPhotoConsent: on } });
  const portalNotices = async () => (await w.db.execute(sql`select r.user_id as "userId" from notification_receipts r join notifications n on n.id = r.notification_id
    where n.kind = 'user.portal_photo' and n.ref ->> 'userId' = ${String(w.users.teacher)} order by r.user_id`)).rows.map((x) => Number((x as { userId: number }).userId));
  const clearNotices = () => w.db.execute(sql`delete from notifications where kind = 'user.portal_photo'`);

  it('409 without a teacher link or without a photo', async () => {
    await upload('secretary');
    expect((await consent('secretary', true)).code).toBe('avatar_consent_no_teacher');
    expect((await consent('teacher', true)).code).toBe('avatar_consent_no_photo');
    const r = await w.call('PUT', API.users.avatarConsent(w.users.secretary), { token: await tok('admin'), body: { consent: true } });
    expect([r.status, r.code]).toEqual([409, 'avatar_consent_no_teacher']);
    // withdrawing is always fine
    expect((await consent('secretary', false)).status).toBe(200);
  });

  it('given by the teacher: stamped, audited, the users:manage holders told; a self upload keeps it (and tells again); an admin upload clears it', async () => {
    await clearNotices();
    await upload('teacher');
    const r = await consent('teacher', true);
    expect(r.status).toBe(200);
    expect(profileOf(r)).toMatchObject({ teacherLinked: true, portalPhoto: { self: true, byName: 'موظف teacher' } });
    expect(await row('teacher')).toMatchObject({ by: w.users.teacher });
    expect(await portalNotices()).toEqual([w.users.owner, w.users.owner2, w.users.admin].sort((a, b) => a - b));
    const audit = (await w.db.execute(sql`select changes from audit_log where model = 'user' and record_id = ${w.users.teacher} order by id desc limit 1`)).rows[0] as { changes: unknown };
    expect(audit.changes).toEqual({ avatarPortalConsent: [false, true] });
    await clearNotices();
    expect(profileOf(await upload('teacher')).portalPhoto).toMatchObject({ self: true });
    expect((await portalNotices()).length).toBe(3);
    const byAdmin = await adminUpload('admin', 'teacher');
    expect(profileOf(byAdmin).portalPhoto).toBeNull();
    expect((await row('teacher')).at).toBeNull();
  });

  it('attested by an admin «بموافقة المدرس» (the admin is not told of their own act); withdrawn by either', async () => {
    await clearNotices();
    await adminUpload('admin', 'teacher');
    const r = await w.call('PUT', API.users.avatarConsent(w.users.teacher), { token: await tok('admin'), body: { consent: true } });
    expect(r.status).toBe(200);
    expect(profileOf(r).portalPhoto).toMatchObject({ self: false, byName: 'موظف admin' });
    expect(await portalNotices()).toEqual([w.users.owner, w.users.owner2].sort((a, b) => a - b));
    expect(profileOf(await consent('teacher', false)).portalPhoto).toBeNull();
  });

  it('another teacher link (or none) through the engine clears it', async () => {
    await upload('teacher');
    await consent('teacher', true);
    const admin = await tok('admin');
    // the same link: kept
    expect((await w.call('PATCH', API.record('user', w.users.teacher), { token: admin, body: { teacherId: w.teacherId } })).status).toBe(200);
    expect((await row('teacher')).at).not.toBeNull();
    const relink = await w.call('PATCH', API.record('user', w.users.teacher), { token: admin, body: { teacherId: w.teacher2Id } });
    expect(relink.status, JSON.stringify(relink.json)).toBe(200);
    expect(await row('teacher')).toMatchObject({ teacherId: w.teacher2Id, at: null, by: null });
    expect((await row('teacher')).path).toMatch(AVATAR_PATH_RE);
  });

  it('the profile says whether the portal is on', async () => {
    expect(profileOf(await w.call('GET', API.me.profile, { token: await tok('teacher') })).portalOn).toBe(false);
    await w.setPortal(true, true);
    expect(profileOf(await w.call('GET', API.me.profile, { token: await tok('teacher') })).portalOn).toBe(true);
    await w.setPortal(false, false);
  });
});

describe.skipIf(!w.up)('«الصورة الشخصية»: a deleted user', () => {
  it('the engine\'s delete (bulk «حذف»; DELETE only archives) removes the user\'s files once committed', async () => {
    const uid = ((await w.db.execute(sql`insert into users (name, login, password_hash) values ('موظف مؤقت', ${`temp${Date.now()}`}, 'x') returning id`)).rows[0] as { id: number }).id;
    const before = w.stored();
    const up = await w.call('PUT', API.users.avatar(uid), { token: await tok('admin'), files: parts() });
    expect(up.status).toBe(200);
    expect(w.stored().length).toBe(before.length + 2);
    // archiving keeps the photo
    expect((await w.call('DELETE', API.record('user', uid), { token: await tok('admin') })).status).toBe(204);
    expect(w.stored().length).toBe(before.length + 2);
    const del = await w.call('POST', API.bulk('user'), { token: await tok('admin'), body: { ids: [uid], action: 'delete' } });
    expect(del.status, JSON.stringify(del.json)).toBeLessThan(300);
    expect((del.json as { affected: number }).affected).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.stored()).toEqual(before);
  });
});
