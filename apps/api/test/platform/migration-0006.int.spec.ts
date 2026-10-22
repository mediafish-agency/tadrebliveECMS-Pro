/**
 * Platform migration 0006_help_placeholders (integration, local docker Postgres on 5433, a throw-away platform database;
 * the hotfix for the two help articles that showed raw «{{n}}» / «{{name}}», docs/QA.md Q1): a database migrated and
 * seeded as production was — the seed before commit 7acaa33, i.e. today's seed with the four broken sentences — gets the
 * seed's corrected text in the draft and the live copy, both languages, and nothing else changes (draft_rev + 1, one
 * epoch bump); run again — twice — it changes nothing, the epoch included; an editor's own text is never overwritten:
 * a rewritten sentence stays, an edit elsewhere in the body is kept around the fixed sentence, a draft already fixed is
 * left alone while its live copy is fixed, an unpublished post keeps no live copy. Skipped when the database is not
 * reachable.
 */
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from './platform-test-db.js';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HELP_ARTICLES, NO_GATES, NO_MEDIA_CONTEXT, SEED_POSTS, offeredPosts, seedCms, seedMarkdown } from '../../src/cms/seed/index.js';
import { migrateDb } from '../../src/db/migrator.js';

const MIGRATION_FILE = '0006_help_placeholders';
const JOURNAL = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: { tag: string; when: number }[] }).entries;
const WHEN = JOURNAL.find((e) => e.tag === MIGRATION_FILE)!.when;
const MIGRATION = readFileSync(fileURLToPath(new URL(`../../drizzle/platform/${MIGRATION_FILE}.sql`, import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

/** The four sentences the seed wrote before commit 7acaa33 (production's seed), and what the seed writes now. */
const FIXES = [
  { slug: 'take-attendance', lang: 'ar', broken: 'إن انقطع الاتصال تظهر «تعديلات غير محفوظة: {{n}}» ويعيد النظام المحاولة وحده.', fixed: 'إن انقطع الاتصال تظهر «تعديلات غير محفوظة» مع عددها، ويعيد النظام المحاولة وحده.' },
  { slug: 'take-attendance', lang: 'en', broken: 'If the connection drops, “{{n}} unsaved changes” shows and the system retries on its own.', fixed: 'If the connection drops, “unsaved changes” shows with their number and the system retries on its own.' },
  { slug: 'self-check-in-and-cards', lang: 'ar', broken: 'يمسح الطالب بطاقته، فيظهر «أهلًا {{name}}» ويُسجَّل حضوره في حصته الحالية.', fixed: 'يمسح الطالب بطاقته، فيرحّب به الجهاز باسمه ويُسجَّل حضوره في حصته الحالية.' },
  { slug: 'self-check-in-and-cards', lang: 'en', broken: 'The student scans it, sees “Welcome, {{name}}” and is checked in to their current session.', fixed: 'The student scans it, is greeted by name and is checked in to their current session.' },
] as const;
type Lang = 'ar' | 'en';
type Body = Record<Lang, string>;

const seedBody = (slug: string): Body => {
  const p = SEED_POSTS.find((x) => x.kind === 'help' && x.slug === slug)!;
  return { ar: p.body.ar, en: p.body.en };
};
/** a seeded body as the seed wrote it before 7acaa33 */
const brokenBody = (slug: string): Body => {
  const b = seedBody(slug);
  for (const f of FIXES.filter((x) => x.slug === slug)) b[f.lang] = b[f.lang].replace(f.fixed, f.broken);
  return b;
};

async function client(): Promise<pg.Client> {
  const cl = new pg.Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: TEST_PLATFORM_DB, connectionTimeoutMillis: 2000,
  });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await createTestPlatformDb();

interface PostRow {
  id: number;
  kind: string;
  slug: string;
  body_md: Body | null;
  body_published: Body | null;
  draft_rev: number;
  search_text: string;
  updated_at: Date;
  [k: string]: unknown;
}

describe.skipIf(!up)('platform migration 0006_help_placeholders (integration)', () => {
  let db: pg.Client;
  const posts = async () => new Map((await db.query<PostRow>('select * from cms_posts order by id')).rows.map((r) => [r.slug, r]));
  const epoch = async () => Number((await db.query<{ epoch: string }>(`select epoch from site_state where scope_key = 'platform'`)).rows[0]!.epoch);
  const setBodies = async (slug: string, md: Body | null, pub: Body | null) => {
    await db.query(`update cms_posts set body_md = $2::jsonb, body_published = $3::jsonb where kind = 'help' and slug = $1`, [slug, JSON.stringify(md), pub && JSON.stringify(pub)]);
  };
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };

  beforeAll(async () => {
    db = await client();
    // production: migrated to 0005, then seeded by the seed of that release (the broken sentences) — no media library
    // then, whatever CMS_SEED_MEDIA_DIR says (P7-Q: the spec is hermetic)
    expect((await seedCms({ mediaDir: null })).seeded).toBe(true);
    for (const slug of ['take-attendance', 'self-check-in-and-cards']) await setBodies(slug, brokenBody(slug), brokenBody(slug));
    // 0006 has not run there, nor anything after it (the migrator runs what is newer than the last row it finds; the
    // later migrations are idempotent and run again with it)
    await db.query('delete from drizzle.__drizzle_migrations where created_at >= $1', [WHEN]);
  }, 60_000);

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    if (up) await dropTestPlatformDb();
  });

  it('the four sentences: each broken one has a placeholder and stands once in the old body; the seed now has the fixed one once', () => {
    for (const f of FIXES) {
      const now = seedBody(f.slug)[f.lang];
      expect(f.broken, f.broken).toMatch(/\{\{(n|name)\}\}/);
      expect(f.fixed).not.toContain('{{');
      expect(now.split(f.fixed), f.fixed).toHaveLength(2);
      expect(now).not.toContain(f.broken);
      expect(brokenBody(f.slug)[f.lang].split(f.broken)).toHaveLength(2);
    }
    // no other seeded help article or blog post holds a raw placeholder
    for (const p of SEED_POSTS) for (const lang of ['ar', 'en'] as const) expect(p.body[lang], `${p.slug} (${lang})`).not.toMatch(/\{\{/);
    expect(HELP_ARTICLES.map((a) => a.slug)).toEqual(expect.arrayContaining(['take-attendance', 'self-check-in-and-cards']));
  });

  it('they are the sentences production\'s seed wrote (the seed before commit 7acaa33; skipped without that history)', () => {
    const show = (rev: string) => spawnSync('git', ['-c', 'safe.directory=*', 'show', `${rev}:apps/api/src/cms/seed/content/help.ts`], { encoding: 'utf8' });
    const before = show('7acaa33^');
    if (before.status !== 0) return; // a shallow clone: the history is not there
    const after = show('7acaa33');
    for (const f of FIXES) {
      expect(before.stdout.split(f.broken), f.broken).toHaveLength(2);
      expect(after.stdout).not.toContain(f.broken);
      expect(after.stdout.split(f.fixed), f.fixed).toHaveLength(2);
    }
  });

  it('a seeded database: both articles get the seed\'s text, AR and EN, draft and live copy; nothing else changes', async () => {
    const before = await posts();
    const epochBefore = await epoch();
    for (const slug of ['take-attendance', 'self-check-in-and-cards']) {
      expect(before.get(slug)!.body_published).toEqual(brokenBody(slug));
      expect(before.get(slug)!.search_text).toMatch(/\{\{(n|name)\}\}/);
    }
    await migrateDb(TEST_PLATFORM_DB, 'platform');
    const after = await posts();
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [slug, row] of after) {
      const old = before.get(slug)!;
      if (slug === 'take-attendance' || slug === 'self-check-in-and-cards') {
        expect(row.body_md, slug).toEqual(seedBody(slug));
        expect(row.body_published, slug).toEqual(seedBody(slug));
        expect(row.draft_rev, slug).toBe(old.draft_rev + 1);
        expect(row.updated_at.getTime(), slug).toBeGreaterThan(old.updated_at.getTime());
        expect(row.search_text, slug).not.toContain('{{');
        const { body_md: _a, body_published: _b, draft_rev: _c, search_text: _d, updated_at: _e, ...rest } = row;
        const { body_md: _f, body_published: _g, draft_rev: _h, search_text: _i, updated_at: _j, ...restOld } = old;
        expect(rest, slug).toEqual(restOld);
      } else {
        expect(row, slug).toEqual(old);
      }
    }
    // every seeded post is now the seed's own text, and no post holds a raw placeholder — as a seed without the media
    // library writes it (Phase 7: its figures dropped), the two articles as this spec set them
    const written = (p: (typeof SEED_POSTS)[number]): Body => (p.kind === 'help' && (p.slug === 'take-attendance' || p.slug === 'self-check-in-and-cards')
      ? { ar: p.body.ar, en: p.body.en } : { ar: seedMarkdown(p.body.ar, NO_MEDIA_CONTEXT), en: seedMarkdown(p.body.en, NO_MEDIA_CONTEXT) });
    // R5: the posts the seed wrote (every gate closed: help/kiosk-tablet, about the mobile app, is held)
    for (const p of offeredPosts(SEED_POSTS, NO_GATES)) expect(after.get(p.slug)!.body_published, p.slug).toEqual(written(p));
    expect(await epoch()).toBe(epochBefore + 1);
    expect((await db.query(`select count(*)::int as n from drizzle.__drizzle_migrations`)).rows[0]).toEqual({ n: JOURNAL.length });
  });

  it('run again — twice — and through migrate: nothing changes, not even the epoch', async () => {
    const before = await posts();
    const epochBefore = await epoch();
    await rerun();
    await rerun();
    await migrateDb(TEST_PLATFORM_DB, 'platform'); // already applied: a no-op
    expect(await posts()).toEqual(before);
    expect(await epoch()).toBe(epochBefore);
  });

  it('an editor\'s text is never overwritten: a rewritten sentence stays, an edit elsewhere is kept around the fixed one', async () => {
    // take-attendance: the editor rewrote the sentence (AR and EN, draft and live): it no longer matches
    const own: Body = {
      ar: seedBody('take-attendance').ar.replace(FIXES[0].fixed, 'إن انقطع الاتصال يظهر عدد التعديلات غير المحفوظة {{n}} ويعيد النظام المحاولة.'),
      en: seedBody('take-attendance').en.replace(FIXES[1].fixed, 'If the connection drops, “{{n}} unsaved changes” shows and it retries.'),
    };
    await setBodies('take-attendance', own, own);
    // self-check-in-and-cards: the editor added a paragraph (draft and live) and left the broken sentences as they were
    const added = (b: Body): Body => ({ ar: `${b.ar}\n\nفقرة أضافها المحرر.`, en: `${b.en}\n\nA paragraph the editor added.` });
    await setBodies('self-check-in-and-cards', added(brokenBody('self-check-in-and-cards')), added(brokenBody('self-check-in-and-cards')));
    const before = await posts();
    const epochBefore = await epoch();
    await rerun();
    const after = await posts();
    expect(after.get('take-attendance')).toEqual(before.get('take-attendance'));
    const check = after.get('self-check-in-and-cards')!;
    expect(check.body_md).toEqual(added(seedBody('self-check-in-and-cards')));
    expect(check.body_published).toEqual(added(seedBody('self-check-in-and-cards')));
    expect(check.draft_rev).toBe(before.get('self-check-in-and-cards')!.draft_rev + 1);
    expect(await epoch()).toBe(epochBefore + 1);
    // and again: nothing
    await rerun();
    expect(await posts()).toEqual(after);
    expect(await epoch()).toBe(epochBefore + 1);
  });

  it('one language, one copy: a draft already fixed stays as it is (no draft_rev bump) while its live copy is fixed; an unpublished post keeps no live copy', async () => {
    // the editor fixed the Arabic draft their own way and published nothing yet; English is still the seeded text
    const draft: Body = { ar: seedBody('take-attendance').ar.replace(FIXES[0].fixed, 'نص المحرر.'), en: brokenBody('take-attendance').en };
    await setBodies('take-attendance', draft, brokenBody('take-attendance'));
    // a help post never published (body_published NULL) that quotes the broken Arabic sentence
    await db.query(
      `insert into cms_posts (kind, slug, title, body_md, status) values ('help', 'hotfix-draft', '{"ar":"مسودة","en":"Draft"}', $1::jsonb, 'draft')`,
      [JSON.stringify({ ar: `قبل. ${FIXES[2].broken} بعد.`, en: '' })],
    );
    const before = await posts();
    await rerun();
    const after = await posts();
    const t = after.get('take-attendance')!;
    expect(t.body_md).toEqual({ ar: draft.ar, en: seedBody('take-attendance').en }); // only English was still broken
    expect(t.body_published).toEqual(seedBody('take-attendance'));
    expect(t.draft_rev).toBe(before.get('take-attendance')!.draft_rev + 1);
    const d = after.get('hotfix-draft')!;
    expect(d.body_md).toEqual({ ar: `قبل. ${FIXES[2].fixed} بعد.`, en: '' });
    expect(d.body_published).toBeNull();

    // the live copy alone still broken (the draft fixed): the draft and its revision stay
    await setBodies('take-attendance', seedBody('take-attendance'), brokenBody('take-attendance'));
    const rev = (await posts()).get('take-attendance')!.draft_rev;
    await rerun();
    const live = (await posts()).get('take-attendance')!;
    expect(live.body_md).toEqual(seedBody('take-attendance'));
    expect(live.body_published).toEqual(seedBody('take-attendance'));
    expect(live.draft_rev).toBe(rev);
  });
});
