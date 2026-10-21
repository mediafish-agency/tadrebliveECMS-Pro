/**
 * Item 20 (p9-fix; docs/CONTRACTS.md «Phase 9 — fixes»): «نشر الموقع» (and a page's publish, which rebuilds the same
 * snapshot) REPORTS what the public learn catalog left out to fit its budget — `warnings`: `learn_trimmed` issues (path
 * `learn`, CenterLearnTrim: the course / preview and why) — and still publishes: a warning, never a refusal. While
 * «التعلّم» is closed the answer is the one of before: no `warnings` key at all, whatever the courses would need.
 * Throw-away `a5` databases (../center-site/fixtures.ts), the real CenterPagesService.
 */
import '../cms/cms-test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS, LEARN_CATALOG_LIMITS, type CenterPublishResponse, type CenterSitePayload } from '@ecms/shared';
import { asUser, openSiteTestEnv, type Center } from '../center-site/fixtures.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { sitePublications } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const pages = new CenterPagesService(new CenterMediaService());
const settings = new CenterSettingsService();
const asOwner = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.owner, fn);
const q = (s: ReturnType<typeof sql>) => c.db.execute(s);
const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;
const L = (ar: string, en = '') => ({ ar, en });
const payload = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0]!.payload as CenterSitePayload;
const BEFORE_KEYS = ['payloadBytes', 'publishedAt', 'siteVersion', 'versionNo'];
let home = 0;

const publishSite = () => asOwner(() => pages.publishSite());
const publishHome = () => asOwner(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));

/** «التعلّم» open for the center (the platform lists it and its portal, both switched on), or closed (`false`). */
async function learning(open: boolean): Promise<void> {
  await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: open ? [c.tenant.id] : [] }, env.platform);
  await putSetting('portal', { allCenters: false, tenantIds: [c.tenant.id] }, env.platform);
  await q(sql`update portal_settings set processor_notice_version = 1, enabled = true`);
  await q(sql`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true where id = 1`);
}

let big = 0;
beforeAll(async () => {
  if (!env.up) return;
  await asOwner(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
  const s = await asOwner(() => settings.get());
  await asOwner(() => settings.save(s.draftRev, { enabled: true }));
  home = (await asOwner(() => pages.list())).find((p) => p.kind === 'home')!.id;
  await publishHome();
  // a public course the budget cannot show whole: 125 lessons (5 past the outline's 120), three free text previews of
  // which the first is a lesson over the preview's 8 KB (so two fit), and a fourth free preview (past the first two)
  big = Number(((await q(sql`
    insert into lrn_courses (slug, title, summary, teacher_id, subject_id, grade_id, status, visibility, settings, published_at)
    values ('big-course', ${json(L('الفيزياء الحديثة', 'Modern physics'))}, ${json(L('ملخص'))}, ${c.teacherId}, ${c.subjectIds[0]}, ${c.gradeIds[1]}, 'published', 'public',
      ${json({ sequential: false, completionPct: null, priceText: null })}, '2026-10-01T10:00:00Z') returning id`)).rows[0] as { id: number }).id);
  const unit = Number(((await q(sql`insert into lrn_units (course_id, title, sort) values (${big}, ${json(L('الوحدة الأولى'))}, 1) returning id`)).rows[0] as { id: number }).id);
  const doc = (text: string) => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const lesson = (title: string, sort: number, body: unknown = null, free = false) =>
    sql`(${big}, ${unit}, 'text', ${json(L(title))}, ${body === null ? null : json(body)}, ${free}, 'published', ${sort})`;
  await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, body, free_preview, status, sort) values ${sql.join([
    lesson('مقدمة طويلة', 0, doc('ف'.repeat(6000)), true), lesson('المعاينة الأولى', 1, doc('أ'), true), lesson('المعاينة الثانية', 2, doc('ب'), true),
    lesson('معاينة رابعة', 3, doc('ج'), true), ...Array.from({ length: 121 }, (_, i) => lesson(`درس ${i + 4}`, i + 4)),
  ], sql`, `)}`);
});

afterAll(async () => {
  await tenantPools().closeAll();
  await env.end();
});

describe.skipIf(!env.up)('item 20: the publish reports the learn catalog\'s trims', () => {
  it('«التعلّم» closed: the answer of before — no `warnings` key (site and page publish), no `learn` in the snapshot', async () => {
    await learning(false);
    for (const r of [await publishSite(), await publishHome()]) {
      expect(Object.keys(r).sort()).toEqual(BEFORE_KEYS);
      expect(JSON.stringify(r)).not.toContain('warnings');
    }
    expect('learn' in (await payload())).toBe(false);
  });

  it('open: «نشر الموقع» publishes AND warns — the preview over 8 KB, the preview past the first two, the outline past 120 lessons', async () => {
    await learning(true);
    const before = (await payload()).version;
    const r: CenterPublishResponse = await publishSite();
    expect(r.siteVersion).toBe(before + 1);
    const course = { slug: 'big-course', title: L('الفيزياء الحديثة', 'Modern physics') };
    const issue = (learn: object) => ({ sectionId: null, path: 'learn', lang: null, code: 'learn_trimmed', learn });
    expect(r.warnings).toEqual([
      issue({ reason: 'preview_bytes', course, lesson: L('مقدمة طويلة'), count: 1 }),
      issue({ reason: 'previews_cap', course, lesson: L('معاينة رابعة'), count: 1 }),
      issue({ reason: 'lessons_cap', course, lesson: null, count: 125 - LEARN_CATALOG_LIMITS.lessonsPerCourse }),
    ]);
    // published, as the warnings say
    const shown = (await payload()).learn!.courses.find((x) => x.slug === 'big-course')!;
    expect(shown.previews.map((p) => p.title.ar)).toEqual(['المعاينة الأولى', 'المعاينة الثانية']);
    expect(shown.outline[0]!.more).toBe(5);
    // a page's publish rebuilds the same snapshot: the same warnings
    expect((await publishHome()).warnings).toEqual(r.warnings);
  });

  it('open, nothing left out: no `warnings` key', async () => {
    await learning(true);
    await q(sql`update lrn_lessons set free_preview = false where course_id = ${big}`);
    await q(sql`update lrn_lessons set status = 'draft' where course_id = ${big} and sort > 100`);
    try {
      const r = await publishSite();
      expect(Object.keys(r).sort()).toEqual(BEFORE_KEYS);
      expect((await payload()).learn!.courses.map((x) => x.slug)).toEqual(['big-course']);
    } finally {
      await q(sql`update lrn_lessons set free_preview = (sort < 4), status = 'published' where course_id = ${big}`);
    }
  });
});
