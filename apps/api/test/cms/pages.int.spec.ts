/**
 * CMS pages, integration on a throw-away platform database (docs/SAAS-DESIGN.md §1.4, §5.3), with a fake ecms-site
 * recording the purges:
 *  - drafts: If-Match required (428), a stale revision is 409 cms_stale_draft, slugs unique / routable;
 *  - publish → immutable version, published_version_id, epoch bump, and the purge — sent with the HKDF site key, only
 *    after the commit (another session already sees the new epoch), never after a rollback, one per transaction;
 *    a failing purge raises `purge_failed` and never fails the publish;
 *  - publish validation (422 cms_publish_invalid, nothing written);
 *  - a live page's slug / title / languages wait for publish; a slug change adds both languages' 301s and rewrites the
 *    navigation; a page published at a redirected path frees it;
 *  - scheduled publish (the job), and a scheduled draft that became invalid (schedule dropped + ops alert);
 *  - versions: the last 30 kept, restore into the draft.
 */
import { removeTestFilesDir, TEST_SECRET_KEY } from './cms-test-env.js';
import { HttpException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';
import { emptyPageDoc, newSection, type L, type SitePageDoc } from '@ecms/shared';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { indexNow } from '../../src/cms/indexnow.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { PostsService } from '../../src/cms/posts.service.js';
import { CmsPublishJob } from '../../src/cms/publish.job.js';
import { siteKeyFrom } from '../../src/cms/site-key.js';
import { bumpSiteEpoch } from '../../src/cms/site-purge.js';
import { MediaService } from '../../src/core/media/media.service.js';
import { runInPlatformTx, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { cmsPageVersions, cmsPages, cmsRedirects, opsAlerts, siteState } from '../../src/db/platform.schema.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, sleep, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const pages = new PagesService(new MediaService());
const globals = new GlobalsService();
const job = new CmsPublishJob(pages, new PostsService());
let admin: AuthUser;
let site: FakeSite;

const need = (t: TestContext) => { if (!cms.up) t.skip(); };
const as = <T>(fn: () => Promise<T>) => asAdmin(db, admin, fn);
const L = (ar: string, en: string): L => ({ ar, en });

/** a complete one-section document */
function richDoc(ar: string, en = `${ar} (en)`): SitePageDoc {
  const s = newSection('rich-text', 'rich01');
  (s.data as { body: L }).body = L(ar, en);
  return { ...emptyPageDoc(), sections: [s] };
}

/** a document missing its English (an FAQ question) */
function faqDoc(): SitePageDoc {
  const s = newSection('faq', 'faq001');
  Object.assign(s.data, { title: L('الأسئلة', 'FAQ'), items: [{ q: L('سؤال؟', ''), a: L('إجابة.', 'Answer.') }] });
  return { ...emptyPageDoc(), sections: [s] };
}

async function apiErr(p: Promise<unknown>): Promise<{ status: number; code: string; details: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) {
      const b = e.getResponse() as { code: string; details: Record<string, unknown> };
      return { status: e.getStatus(), code: b.code, details: b.details };
    }
    throw e;
  }
  throw new Error('expected an API error');
}

/**
 * Page slugs that are also reserved CENTER slugs (RESERVED_SLUGS): kept out of `slug: '…'` literals, which
 * packages/shared/test/reserved-slugs.spec.ts reads as center fixtures.
 */
const PAGE_SLUG = { admin: 'admin', signup: 'signup', pricing: 'pricing' } as const;

const epochNow = async (): Promise<number> => Number((await db.select().from(siteState).where(eq(siteState.scopeKey, 'platform')))[0]?.epoch ?? 0);

async function createPublished(slug: string, kind: 'about' | 'contact' | 'pricing' | 'standard' | 'demo' | 'landing', text: string) {
  const p = await as(() => pages.create({ slug, kind, title: L(`صفحة ${text}`, `Page ${text}`) }));
  const saved = await as(() => pages.saveDraft(p.id, p.draftRev, { draft: richDoc(text) }));
  const pub = await as(() => pages.publish(p.id, { draftRev: saved.draftRev }));
  return { id: p.id, draftRev: saved.draftRev, pub };
}

beforeAll(async () => {
  if (!cms.up) return;
  admin = await mkAdmin(db);
  site = await fakeSite(cms.observer);
  registerCmsHooks();
});

afterAll(async () => {
  await site?.close();
  await cms.end();
  removeTestFilesDir();
});

describe('page drafts', () => {
  it('create, save with If-Match, refuse a missing or stale revision', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'about', kind: 'about', title: L('من نحن', 'About us') }));
    expect(p).toMatchObject({ slug: 'about', draftRev: 1, publishState: 'draft', status: 'draft', langs: ['ar', 'en'], publishedVersionId: null });
    expect(await apiErr(as(() => pages.saveDraft(p.id, null, { draft: richDoc('أ') })))).toMatchObject({ status: 428, code: 'cms_if_match_required' });
    const r = await as(() => pages.saveDraft(p.id, 1, { draft: richDoc('نص أول'), title: L('عن المنصة', 'About') }));
    expect(r.draftRev).toBe(2);
    expect(r).not.toHaveProperty('draft');
    expect(await apiErr(as(() => pages.saveDraft(p.id, 1, { draft: richDoc('متأخر') })))).toMatchObject({ status: 409, code: 'cms_stale_draft', details: { draftRev: 2 } });
    const got = await as(() => pages.get(p.id));
    expect(got).toMatchObject({ draftRev: 2, title: L('عن المنصة', 'About'), draftUpdatedBy: admin.id });
    expect((got.draft.sections[0]!.data as { body: L }).body.ar).toBe('نص أول');
    // never published: the columns follow the draft directly
    expect((await db.select().from(cmsPages).where(eq(cmsPages.id, p.id)))[0]!.title).toEqual(L('عن المنصة', 'About'));
  });

  it('keeps slugs unique and on paths ecms-site renders; one home page', async (t) => {
    need(t);
    const a = await as(() => pages.create({ slug: 'demo', kind: 'demo', title: L('عرض', 'Demo') }));
    expect(await apiErr(as(() => pages.create({ slug: 'demo', kind: 'standard', title: L('نسخة', 'Copy') })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    expect(await apiErr(as(() => pages.saveDraft(a.id, a.draftRev, { draft: richDoc('x'), slug: 'about' })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    expect(await apiErr(as(() => pages.saveDraft(a.id, a.draftRev, { draft: richDoc('x'), slug: PAGE_SLUG.admin })))).toMatchObject({ status: 422, code: 'cms_slug_invalid' });
    expect(await apiErr(as(() => pages.create({ slug: PAGE_SLUG.signup, kind: 'standard', title: L('س', 's') })))).toMatchObject({ code: 'cms_slug_invalid' });
    await as(() => pages.create({ slug: 'home', kind: 'home', title: L('الرئيسية', 'Home') }));
    expect(await apiErr(as(() => pages.create({ slug: 'home-2', kind: 'home', title: L('رئيسية أخرى', 'Another') })))).toMatchObject({ code: 'cms_slug_taken' });
    const list = await as(() => pages.list());
    expect(list[0]!.kind).toBe('home');
    expect(list.map((x) => x.slug)).toEqual(expect.arrayContaining(['about', 'demo']));
  });

  it('creates one system page of a kind even when two creates race', async (t) => {
    need(t);
    // another create of the same kind, mid-transaction (it holds the kind's lock and has inserted, not yet committed)
    const other = await cms.pool.connect();
    try {
      await other.query('begin');
      await other.query(`select pg_advisory_xact_lock(hashtext('cms_pages:system_404'))`);
      await other.query(`insert into cms_pages (slug, kind, title) values ('not-found', 'system_404', '{"ar":"غير موجودة","en":"Not found"}')`);
      const mine = apiErr(as(() => pages.create({ slug: 'not-found-2', kind: 'system_404', title: L('غير موجودة', 'Not found') })));
      await sleep(300);
      await other.query('commit');
      expect(await mine).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    } finally {
      other.release();
    }
    expect(await db.select().from(cmsPages).where(eq(cmsPages.kind, 'system_404'))).toHaveLength(1);
  });
});

describe('publish, epoch and purge', () => {
  it('publishes an immutable version, bumps the epoch and purges after the commit with the site key', async (t) => {
    need(t);
    const before = await epochNow();
    const { id, pub } = await createPublished('contact', 'contact', 'تواصل');
    expect(pub).toMatchObject({ versionNo: 1, publishAt: null, epoch: before + 1 });
    await expect.poll(() => site.seen.find((s) => s.epoch === pub.epoch)).toBeTruthy();
    const seen = site.seen.find((s) => s.epoch === pub.epoch)!;
    expect(seen).toMatchObject({ scope: 'platform', key: siteKeyFrom(TEST_SECRET_KEY) });
    expect(seen.committedEpoch).toBeGreaterThanOrEqual(pub.epoch!); // ecms-site can already read what it is told about
    const got = await as(() => pages.get(id));
    expect(got).toMatchObject({ status: 'published', publishState: 'published', publishedVersionNo: 1, publishAt: null });
    const [v] = await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.pageId, id));
    expect(v).toMatchObject({ versionNo: 1, publishedBy: admin.id });
    expect(v!.doc.title).toEqual(L('صفحة تواصل', 'Page تواصل'));
    // versions are immutable
    await expect(db.update(cmsPageVersions).set({ note: 'x' }).where(eq(cmsPageVersions.id, v!.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) } });
    // a draft change shows as «تعديلات غير منشورة»
    await as(() => pages.saveDraft(id, got.draftRev, { draft: richDoc('تواصل معنا') }));
    expect((await as(() => pages.get(id))).publishState).toBe('changed');
  });

  it('never purges after a rollback, and sends one purge per transaction (the highest epoch)', async (t) => {
    need(t);
    const n = site.seen.length;
    const before = await epochNow();
    await expect(as(() => runInPlatformTx(async (tx) => {
      await bumpSiteEpoch(tx);
      throw new Error('boom');
    }))).rejects.toThrow('boom');
    await sleep(300);
    expect(site.seen.length).toBe(n);
    expect(await epochNow()).toBe(before);

    const last = await as(() => runInPlatformTx(async (tx) => {
      await bumpSiteEpoch(tx);
      await bumpSiteEpoch(tx);
      return bumpSiteEpoch(tx);
    }));
    expect(last).toBe(before + 3);
    await expect.poll(() => site.seen.length).toBe(n + 1);
    await sleep(200);
    expect(site.seen.length).toBe(n + 1);
    expect(site.seen.at(-1)).toMatchObject({ epoch: before + 3, committedEpoch: before + 3 });
  });

  it('a failing purge raises purge_failed and never fails the publish', async (t) => {
    need(t);
    site.status = 500;
    try {
      const { pub } = await createPublished('p/offer', 'standard', 'عرض');
      expect(pub.epoch).toBeGreaterThan(0);
      await expect.poll(async () => (await db.select().from(opsAlerts).where(eq(opsAlerts.kind, 'purge_failed'))).length).toBe(1);
      const [alert] = await db.select().from(opsAlerts).where(eq(opsAlerts.kind, 'purge_failed'));
      expect(alert).toMatchObject({ subject: 'platform', details: { epoch: pub.epoch, error: 'status 500' } });
    } finally {
      site.status = 204;
    }
  });

  it('refuses incomplete content with every issue, writing nothing and purging nothing', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'p/questions', kind: 'standard', title: L('أسئلة', '') }));
    const saved = await as(() => pages.saveDraft(p.id, p.draftRev, { draft: faqDoc() }));
    const n = site.seen.length;
    const e = await apiErr(as(() => pages.publish(p.id, { draftRev: saved.draftRev })));
    expect(e).toMatchObject({ status: 422, code: 'cms_publish_invalid' });
    expect(e.details['issues']).toEqual(expect.arrayContaining([
      { sectionId: null, path: 'title', lang: 'en', code: 'required' },
      { sectionId: 'faq001', path: 'items.0.q', lang: 'en', code: 'required' },
    ]));
    expect(await apiErr(as(() => pages.publish(p.id, { draftRev: saved.draftRev - 1 })))).toMatchObject({ code: 'cms_stale_draft' });
    await sleep(200);
    expect(site.seen.length).toBe(n);
    expect(await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.pageId, p.id))).toEqual([]);
  });
});

describe('a live page', () => {
  it('SEO-A: a publish announces the page\'s URLs to IndexNow after its commit — its old ones too when it moved; a noindex page never', async (t) => {
    need(t);
    const submit = vi.spyOn(indexNow, 'submit');
    try {
      const { id } = await createPublished('p/seo-a-news', 'standard', 'خبر');
      expect(submit).toHaveBeenLastCalledWith(['http://ecms.localhost/p/seo-a-news', 'http://ecms.localhost/en/p/seo-a-news']);
      const cur = await as(() => pages.get(id));
      const moved = await as(() => pages.saveDraft(id, cur.draftRev, { draft: cur.draft, slug: 'p/seo-a-moved' }));
      await as(() => pages.publish(id, { draftRev: moved.draftRev }));
      expect(submit).toHaveBeenLastCalledWith([
        'http://ecms.localhost/p/seo-a-moved', 'http://ecms.localhost/en/p/seo-a-moved', 'http://ecms.localhost/p/seo-a-news', 'http://ecms.localhost/en/p/seo-a-news',
      ]);
      const n = submit.mock.calls.length;
      const hidden = await as(() => pages.create({ slug: 'p/seo-a-hidden', kind: 'standard', title: L('صفحة مخفية', 'Hidden page') }));
      const doc = richDoc('مخفية');
      const saved = await as(() => pages.saveDraft(hidden.id, hidden.draftRev, { draft: { ...doc, seo: { ...doc.seo, noindex: true } } }));
      await as(() => pages.publish(hidden.id, { draftRev: saved.draftRev }));
      expect(submit.mock.calls.length).toBe(n);
    } finally {
      submit.mockRestore();
    }
  });

  it('keeps slug, title and languages with the draft until publish; a slug change adds 301s and rewrites the navigation', async (t) => {
    need(t);
    // a campaign page may drop English; the core marketing pages may not
    const { id } = await createPublished('pricing', 'landing', 'الأسعار');
    // the navigation links to the page by id and by path, in both languages
    const nav = {
      items: [{ label: L('الأسعار', 'Pricing'), href: '/pricing', pageId: id }, { label: L('Pricing', 'Pricing'), href: '/en/pricing#plans' }],
      cta: null,
    };
    const g = await as(() => globals.save('nav', 0, nav));
    await as(() => globals.publish('nav', g.draftRev));

    const cur = await as(() => pages.get(id));
    await as(() => pages.saveDraft(id, cur.draftRev, { draft: cur.draft, slug: 'p/plans', title: L('الباقات', 'Plans'), langs: ['ar'] }));
    const pending = await as(() => pages.get(id));
    expect(pending).toMatchObject({ slug: 'p/plans', title: L('الباقات', 'Plans'), langs: ['ar'], publishState: 'changed' });
    // what ecms-site reads has not moved
    const [col] = await db.select().from(cmsPages).where(eq(cmsPages.id, id));
    expect(col).toMatchObject({ slug: PAGE_SLUG.pricing, title: L('صفحة الأسعار', 'Page الأسعار'), langs: ['ar', 'en'] });
    expect((await as(() => pages.list())).find((x) => x.id === id)).toMatchObject({ slug: 'p/plans', publishState: 'changed' });
    // nobody else may take the pending slug
    expect(await apiErr(as(() => pages.create({ slug: 'p/plans', kind: 'standard', title: L('ب', 'b') })))).toMatchObject({ code: 'cms_slug_taken' });

    const pub = await as(() => pages.publish(id, { draftRev: pending.draftRev }));
    expect(pub.versionNo).toBe(2);
    const [after] = await db.select().from(cmsPages).where(eq(cmsPages.id, id));
    expect(after).toMatchObject({ slug: 'p/plans', title: L('الباقات', 'Plans'), langs: ['ar'] });
    expect(jsonbHasMeta(after!.draft)).toBe(false);
    expect((await as(() => pages.get(id))).publishState).toBe('published');
    const redirects = await db.select().from(cmsRedirects).orderBy(cmsRedirects.fromPath);
    expect(redirects.map((r) => [r.fromPath, r.toPath, r.code, r.auto])).toEqual(expect.arrayContaining([
      ['/en/pricing', '/en/p/plans', 301, true], ['/pricing', '/p/plans', 301, true],
    ]));
    const navNow = await as(() => globals.get('nav'));
    expect((navNow.published as typeof nav).items.map((i) => i.href)).toEqual(['/p/plans', '/en/p/plans#plans']);
    expect((navNow.draft as typeof nav).items.map((i) => i.href)).toEqual(['/p/plans', '/en/p/plans#plans']);

    // a new page published at the old address frees it (no redirect hides it); the pricing page must offer English
    const priced = await createPublished('pricing', 'pricing', 'أسعار جديدة');
    const p2 = await as(() => pages.get(priced.id));
    const arOnly = await as(() => pages.saveDraft(priced.id, p2.draftRev, { draft: p2.draft, langs: ['ar'] }));
    expect(await apiErr(as(() => pages.publish(priced.id, { draftRev: arOnly.draftRev })))).toMatchObject({
      status: 422, code: 'cms_publish_invalid', details: { issues: [{ sectionId: null, path: 'langs', lang: 'en', code: 'required' }] },
    });
    const left = (await db.select().from(cmsRedirects)).map((r) => r.fromPath);
    expect(left).not.toContain('/pricing');
    expect(left).not.toContain('/en/pricing');
  });
});

const jsonbHasMeta = (d: unknown): boolean => !!d && typeof d === 'object' && '_meta' in d;

describe('scheduled publish', () => {
  it('publishes at the time with the job; a draft that became invalid loses its schedule and raises an alert', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'p/later', kind: 'standard', title: L('لاحقًا', 'Later') }));
    const s = await as(() => pages.saveDraft(p.id, p.draftRev, { draft: richDoc('قريبًا') }));
    const at = new Date(Date.now() + 3_600_000);
    const r = await as(() => pages.publish(p.id, { draftRev: s.draftRev, publishAt: at.toISOString() }));
    expect(r).toEqual({ versionId: null, versionNo: null, publishedAt: null, publishAt: at.toISOString(), epoch: null });
    expect(await as(() => pages.get(p.id))).toMatchObject({ publishState: 'scheduled', status: 'scheduled', publishAt: at.toISOString() });
    expect((await job.tick(new Date(), db)).published).toEqual([]);
    const run = await job.tick(new Date(at.getTime() + 60_000), db);
    expect(run.published).toEqual([{ kind: 'page', id: p.id }]);
    expect(await as(() => pages.get(p.id))).toMatchObject({ publishState: 'published', status: 'published', publishAt: null, publishedVersionNo: 1 });

    const q = await as(() => pages.create({ slug: 'p/broken', kind: 'standard', title: L('مكسورة', 'Broken') }));
    const qs = await as(() => pages.saveDraft(q.id, q.draftRev, { draft: richDoc('كاملة') }));
    await as(() => pages.publish(q.id, { draftRev: qs.draftRev, publishAt: at.toISOString() }));
    await as(() => pages.saveDraft(q.id, qs.draftRev, { draft: faqDoc() })); // the English went missing meanwhile
    const run2 = await job.tick(new Date(at.getTime() + 60_000), db);
    expect(run2.failed).toEqual([{ kind: 'page', id: q.id, reason: 'cms_publish_invalid' }]);
    expect(await as(() => pages.get(q.id))).toMatchObject({ publishAt: null, status: 'draft', publishState: 'draft' });
    const [alert] = await db.select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'cms_publish_failed'), eq(opsAlerts.subject, `page:${q.id}`)));
    expect(alert).toBeTruthy();
  });

  it('two API processes running the job at once publish a due page once', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'p/twice', kind: 'standard', title: L('مرة واحدة', 'Once') }));
    const s = await as(() => pages.saveDraft(p.id, p.draftRev, { draft: richDoc('مرة') }));
    const at = new Date(Date.now() + 3_600_000);
    await as(() => pages.publish(p.id, { draftRev: s.draftRev, publishAt: at.toISOString() }));
    const other = new CmsPublishJob(pages, new PostsService()); // the second process's job
    const due = new Date(at.getTime() + 60_000);
    const runs = await Promise.all([job.tick(due, db), other.tick(due, db)]);
    expect(runs.flatMap((r) => r.published).filter((x) => x.id === p.id)).toHaveLength(1);
    expect(runs.flatMap((r) => r.failed)).toEqual([]);
    expect(await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.pageId, p.id))).toHaveLength(1);
  });
});

describe('versions', () => {
  it('keeps the last 30 and restores one into the draft', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'p/history', kind: 'standard', title: L('السجل', 'History') }));
    let rev = p.draftRev;
    for (let i = 1; i <= 32; i++) {
      rev = (await as(() => pages.saveDraft(p.id, rev, { draft: richDoc(`نسخة ${i}`) }))).draftRev;
      await as(() => pages.publish(p.id, { draftRev: rev, note: `v${i}` }));
    }
    const versions = await as(() => pages.versions(p.id));
    expect(versions).toHaveLength(30);
    expect(versions[0]).toMatchObject({ versionNo: 32, note: 'v32', publishedBy: admin.id, publishedByName: admin.name });
    expect(versions.at(-1)!.versionNo).toBe(3);
    expect(await apiErr(as(() => pages.restore(p.id, 2, null)))).toMatchObject({ status: 404, code: 'cms_not_found' });
    expect(await apiErr(as(() => pages.restore(p.id, 5, rev - 1)))).toMatchObject({ code: 'cms_stale_draft' });
    const restored = await as(() => pages.restore(p.id, 5, rev));
    expect(restored.draftRev).toBe(rev + 1);
    expect((restored.draft.sections[0]!.data as { body: L }).body.ar).toBe('نسخة 5');
    expect(restored.publishState).toBe('changed');
    // the live version did not move
    const [row] = await db.select({ v: cmsPageVersions.versionNo }).from(cmsPages)
      .innerJoin(cmsPageVersions, eq(cmsPageVersions.id, cmsPages.publishedVersionId)).where(eq(cmsPages.id, p.id));
    expect(row!.v).toBe(32);
    const count = await db.execute(sql`select count(*)::int as n from cms_page_versions where page_id = ${p.id}`);
    expect((count.rows[0] as { n: number }).n).toBe(30);
  });
});
