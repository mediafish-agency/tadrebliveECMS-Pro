/**
 * The media buyer's funnel (scripts/campaign/media-buyer/funnel.mjs, run on the server against the platform DB): its
 * three queries, read from the script itself, against a throw-away platform database migrated with the real migrations
 * (0019 included): per ad and per day the campaign's signups — started, verified, done, done_consented, paid — and, from
 * tenant_activity, `activated` (the center's first attendance within 72 h of its creation) and `with_students`. A
 * signup outside the campaign or before its start is not counted; a center never read counts in neither. Skipped
 * without the local Postgres.
 */
import { TEST_PLATFORM_DB, createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const up = await createTestPlatformDb();
const SCRIPT = readFileSync(fileURLToPath(new URL('../../../../scripts/campaign/media-buyer/funnel.mjs', import.meta.url)), 'utf8');
const constOf = (name: string): string => {
  const m = new RegExp(`const ${name} = (['\`])([\\s\\S]*?)\\1;`).exec(SCRIPT);
  if (!m) throw new Error(`funnel.mjs: no ${name}`);
  return m[2]!;
};
const SINCE = constOf('SINCE');
const CAMPAIGN = constOf('CAMPAIGN');
const COUNTS = constOf('COUNTS');
/** The script's queries in its order (byAd, byDay, bySource), with COUNTS in place. */
const QUERIES = [...SCRIPT.matchAll(/c\.query\(`(select[\s\S]*?)`, \[/g)].map((m) => m[1]!.replace('${COUNTS}', COUNTS));

const H = 3_600_000;

describe.skipIf(!up)('the media buyer\'s funnel (funnel.mjs) against the platform schema', () => {
  let db: pg.Client;
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.query(text, params)).rows as T[];
  let n = 0;

  /** A signup of the campaign (ad `content`), its center created at `createdAt` with its activity (null: never read). */
  async function signup(o: { content?: string; campaign?: string; status?: string; at?: Date; activity?: { firstAttendanceH: number | null; students: number } | null }) {
    const id = ++n;
    const at = o.at ?? new Date();
    let tenantId: number | null = null;
    if (o.status === 'done' || o.status === undefined) {
      tenantId = (await q<{ id: number }>(`insert into tenants (slug, name_ar, db_name, status, created_at) values ($1, 'مركز', $2, 'active', $3) returning id`,
        [`mb${id}`, `ecms_t_mb${id}`, at]))[0]!.id;
      if (o.activity) {
        const first = o.activity.firstAttendanceH === null ? null : new Date(at.getTime() + o.activity.firstAttendanceH * H);
        await q(`insert into tenant_activity (tenant_id, metrics, first_attendance_at) values ($1, $2::jsonb, $3)`,
          [tenantId, JSON.stringify({ students: o.activity.students, groups: 1, sessionsTaken: first ? 1 : 0, attendanceMarks: first ? 3 : 0, payments: 0 }), first]);
      }
    }
    await q(`insert into signups (public_id, status, phone_e164, utm, tenant_id, created_at, consents) values ($1, $2, $3, $4::jsonb, $5, $6, '{}'::jsonb)`, [
      randomUUID(), o.status ?? 'done', `+2010${String(id).padStart(8, '0')}`,
      JSON.stringify({ source: 'facebook', campaign: o.campaign ?? 'p7_leads_owners_202611_lifetime', content: o.content ?? 'attend-vid15_v3' }), tenantId, at,
    ]);
  }

  beforeAll(async () => {
    db = new pg.Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: TEST_PLATFORM_DB });
    await db.connect();
    const now = new Date(Math.max(Date.now(), Date.parse(SINCE.replace(' ', 'T').replace(/\+(\d\d)$/, '+$1:00')) + 2 * H));
    const at = new Date(now.getTime() - H);
    await signup({ at, activity: { firstAttendanceH: 20, students: 12 } }); // activated, with students
    await signup({ at, activity: { firstAttendanceH: 100, students: 3 } }); // late: with students only
    await signup({ at, activity: { firstAttendanceH: null, students: 0 } }); // read, nothing done
    await signup({ at, activity: null }); // never read
    await signup({ at, status: 'verified', activity: null }); // no center yet
    await signup({ at, content: 'wa-img_v3', activity: { firstAttendanceH: 2, students: 1 } });
    await signup({ at, campaign: 'other_campaign', activity: { firstAttendanceH: 1, students: 5 } }); // not this campaign
  }, 60_000);

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    await dropTestPlatformDb();
  }, 60_000);

  it('reads the three queries of the script (it runs them in one read-only transaction)', () => {
    expect(QUERIES).toHaveLength(3);
    expect(COUNTS).toContain('as activated');
    expect(COUNTS).toContain('as with_students');
    expect(SCRIPT).toContain("BEGIN READ ONLY");
  });

  it('per ad: activated and with_students from tenant_activity, beside the signup counts', async () => {
    const byAd = await q(QUERIES[0]!, [SINCE, CAMPAIGN]);
    expect(byAd).toEqual([
      { ad: 'attend-vid15_v3', started: 5, verified: 5, done: 4, done_consented: 0, paid: 0, activated: 1, with_students: 2 },
      { ad: 'wa-img_v3', started: 1, verified: 1, done: 1, done_consented: 0, paid: 0, activated: 1, with_students: 1 },
    ]);
  });

  it('per day and per source: the same columns', async () => {
    const byDay = await q<Record<string, unknown>>(QUERIES[1]!, [SINCE, CAMPAIGN]);
    expect(byDay).toHaveLength(1);
    expect(byDay[0]).toMatchObject({ started: 6, done: 5, activated: 2, with_students: 3 });
    const bySource = await q<Record<string, unknown>>(QUERIES[2]!, [SINCE]);
    expect(bySource).toEqual([{ source: 'facebook', started: 7, verified: 7, done: 6, done_consented: 0, paid: 0, activated: 3, with_students: 4 }]);
  });
});
