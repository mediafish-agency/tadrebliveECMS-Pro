/**
 * «الموقع المبدئي» — the starter site (POST API.website.starter; docs/SAAS-DESIGN.md §6): DRAFTS of the main pages
 * (home, courses, teachers, schedule, about, contact, register) built for the chosen theme from the center's settings
 * (name, phones, WhatsApp, address) — the courses / teachers / schedule sections are data-bound, so they show the
 * published groups and teachers by themselves. It NEVER publishes anything.
 *
 * Idempotent: a page of a kind that exists is kept (`kept`), unless `overwrite` replaces its draft (its live version
 * stays until «نشر»); the site settings get the menu, the header button, the contact block and the SEO description
 * only where they are still empty / untouched, and the theme picked whenever no page was kept (or with `overwrite`;
 * see starterSettings). Every page and settings change is audited. One run at a time per center (advisory lock).
 *
 * New centers: generateStarterSite() is the hook the signup provisioning calls once the center's database is ready
 * (outside any request: it opens its own context on the given pool).
 */
import { eq, ne, sql, and } from 'drizzle-orm';
import {
  CENTER_PAGE_TITLES, emptySeo, newCenterSection, normalizeEgMobile,
  type CenterBlockType, type CenterPageDoc, type CenterPageKind, type CenterSection, type CenterSiteSettingsDto, type CenterStarterResponse, type L, type SiteThemeKey,
} from '@ecms/shared';
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { runInTx, runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants } from '../../db/platform.schema.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import { sitePages, siteSettings } from '../../db/tenant.schema.js';
import type { PlatformDb, TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { loadCenter, type CenterRow } from '../../modules/billing/sql.js';
import { jsonChanges, siteAudit, uid } from './common.js';
import { createPage } from './pages.service.js';
import { starterDescriptionOf } from './seo-facts.js';
import { loadSettings, settingsDto, themeChoice } from './settings.service.js';

/** The kinds the starter writes, in menu order. */
export const STARTER_KINDS = ['home', 'courses', 'teachers', 'schedule', 'about', 'contact', 'register'] as const satisfies readonly CenterPageKind[];
const MENU_KINDS = ['courses', 'teachers', 'schedule', 'about', 'contact'] as const;

const l = (ar: string, en: string): L => ({ ar, en });
const link = (ar: string, en: string, href: string) => ({ label: l(ar, en), href });

/** Section variants per theme (each theme has its own look: a split or centered hero, cards or a list…). */
const LOOK: Record<SiteThemeKey, { hero: string; courses: string; teachers: string }> = {
  signal: { hero: 'split', courses: 'grid', teachers: 'grid' },
  academic: { hero: 'centered', courses: 'list', teachers: 'list' },
  fresh: { hero: 'split', courses: 'grid', teachers: 'grid' },
  minimal: { hero: 'centered', courses: 'list', teachers: 'grid' },
};

function section<T extends CenterBlockType>(type: T, data: Partial<CenterSection<T>['data']> = {}, variant?: string): CenterSection {
  const s = newCenterSection(type);
  return { ...s, ...(variant ? { variant } : {}), data: { ...s.data, ...data } } as CenterSection;
}

const doc = (...sections: CenterSection[]): CenterPageDoc => ({ sections, seo: emptySeo() });

/** The draft of each starter page for `name` in `theme`. */
export function starterDocs(name: L, theme: SiteThemeKey): Record<(typeof STARTER_KINDS)[number], CenterPageDoc> {
  const look = LOOK[theme] ?? LOOK.signal;
  const register = link('سجّل الآن', 'Register now', '/register');
  const ctaBand = () => section('cta-band', {
    title: l('احجز مكانك في المجموعة المناسبة', 'Book your place in the right group'),
    text: l('سجّل بياناتك، وسيتواصل معك المركز لتأكيد الموعد.', 'Send your details and the center will contact you to confirm.'),
    primary: register,
    secondary: link('تواصل معنا', 'Contact us', '/contact'),
  }, theme === 'minimal' ? 'light' : 'brand');
  return {
    home: doc(
      section('hero', {
        title: name,
        subtitle: l('مجموعات دراسية منظمة مع مدرسين متميزين ومتابعة مستمرة لمستوى كل طالب.', 'Well-organized study groups with dedicated teachers and close follow-up of every student.'),
        primary: register,
        secondary: link('تعرّف على المجموعات', 'See our courses', '/courses'),
        badges: [
          { icon: 'users', text: l('مجموعات منظمة', 'Organized groups') },
          { icon: 'calendar-days', text: l('مواعيد ثابتة', 'Fixed schedules') },
          { icon: 'chart-no-axes-column', text: l('متابعة مستمرة', 'Regular follow-up') },
        ],
      }, look.hero),
      section('courses', { limit: 6, more: link('عرض كل المجموعات', 'See all courses', '/courses') }, look.courses),
      section('teachers', { limit: 6, more: link('تعرّف على المدرسين', 'Meet our teachers', '/teachers') }, look.teachers),
      ctaBand(),
      section('contact', { text: l('يسعدنا الرد على استفساراتكم.', 'We are happy to answer your questions.') }),
    ),
    courses: doc(
      section('courses', { subtitle: l('اختر المجموعة المناسبة لصفك الدراسي.', 'Choose the right group for your grade.') }, 'grade-tabs'),
      ctaBand(),
    ),
    teachers: doc(
      section('teachers', { subtitle: l('نخبة من المدرسين ذوي الخبرة.', 'Experienced teachers.') }, look.teachers),
      ctaBand(),
    ),
    schedule: doc(
      section('schedule', { note: l('المواعيد قابلة للتغيير، ويُبلَّغ الطلاب بأي تعديل.', 'Times may change; students are told of any change.') }),
      ctaBand(),
    ),
    about: doc(
      section('about', {
        body: l(
          `يقدم ${name.ar} مجموعات دراسية لمختلف الصفوف الدراسية، مع مدرسين ذوي خبرة، ومتابعة دورية لمستوى الطلاب، وتواصل مستمر مع أولياء الأمور.`,
          `${name.en || name.ar} offers study groups for many grades, with experienced teachers, regular follow-up of every student and continuous contact with parents.`,
        ),
        highlights: [
          { icon: 'book-user', text: l('مدرسون ذوو خبرة', 'Experienced teachers') },
          { icon: 'users', text: l('مجموعات بأعداد مناسبة', 'Groups of the right size') },
          { icon: 'message-circle', text: l('تواصل مستمر مع أولياء الأمور', 'Regular contact with parents') },
        ],
      }, 'text'),
      ctaBand(),
    ),
    contact: doc(
      section('contact', { text: l('يسعدنا الرد على استفساراتكم.', 'We are happy to answer your questions.') }),
      section('inquiry-form', {
        form: 'inquiry', title: l('أرسل استفسارك', 'Send us a question'),
        text: l('اكتب بياناتك واستفسارك، وسيتواصل معك المركز في أقرب وقت.', 'Write your details and question; the center will contact you soon.'),
        askGuardian: false, askGrade: true, askSubject: true, askCourse: false, submitLabel: l('إرسال', 'Send'),
      }),
    ),
    register: doc(
      section('inquiry-form', {
        form: 'registration',
        text: l('اختر المجموعة المناسبة وسجّل بياناتك، وسيتواصل معك المركز لتأكيد التسجيل.', 'Choose a group and send your details; the center will contact you to confirm.'),
      }),
      section('courses', { limit: 0 }, 'list'),
    ),
  };
}

const isBlankL = (v: L | null | undefined) => !v || (!v.ar.trim() && !v.en.trim());

/**
 * The settings the starter fills where they are still empty, and the theme picked in the dialog: while the settings
 * were never saved or with `overwrite` (the theme's own colours), and whenever the starter wrote every page itself
 * (`fresh`: no page was kept — nothing of an old look to keep; the theme already saved keeps the center's colours).
 */
function starterSettings(
  s: CenterSiteSettingsDto, center: CenterRow, name: L, theme: SiteThemeKey, o: { pristine: boolean; overwrite: boolean; fresh: boolean }, description: L,
): Partial<CenterSiteSettingsDto> {
  const out: Partial<CenterSiteSettingsDto> = {};
  if (o.pristine || o.overwrite || (o.fresh && s.themeKey !== theme)) {
    out.themeKey = theme;
    out.tokens = themeChoice(theme);
  }
  if (!s.header.nav.length) out.header = { ...s.header, nav: MENU_KINDS.map((kind) => ({ kind })), cta: s.header.cta ?? link('سجّل الآن', 'Register now', '/register') };
  const c = s.contact;
  if (!c.phones.length && isBlankL(c.address) && !c.whatsapp) {
    const phone = center.phone?.trim();
    out.contact = {
      ...c,
      phones: phone && /^\+?[0-9][0-9 -]{4,22}$/.test(phone) ? [phone] : [],
      whatsapp: normalizeEgMobile(center.whatsapp ?? center.phone ?? ''),
      address: l(center.address?.trim().slice(0, 300) ?? '', ''),
    };
  }
  // SEO-B: a description of THIS center (its name, governorate and subjects: seo-facts.ts), never one text shared by
  // every starter site; the builder's check card asks the center to rewrite it in its own words
  if (isBlankL(s.seoDefaults.description)) out.seoDefaults = { ...s.seoDefaults, description };
  return out;
}

/** The starter in `tx` (the API's POST and generateStarterSite). */
export async function buildStarterSite(tx: TenantConn, t: Pick<TenantRecord, 'nameAr' | 'nameEn'>, theme: SiteThemeKey, overwrite = false): Promise<CenterStarterResponse> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('site_starter'))`);
  const center = await loadCenter(tx);
  const name: L = { ar: center.nameAr?.trim() || t.nameAr, en: center.nameEn?.trim() || t.nameEn?.trim() || '' };
  const docs = starterDocs(name, theme);
  const out: CenterStarterResponse = { created: [], kept: [] };
  for (const [i, kind] of STARTER_KINDS.entries()) {
    const [existing] = await tx.select({ id: sitePages.id, draftRev: sitePages.draftRev }).from(sitePages)
      .where(and(eq(sitePages.kind, kind), ne(sitePages.status, 'archived'))).for('update');
    if (existing && !overwrite) {
      out.kept.push(existing.id);
      continue;
    }
    if (existing) {
      await tx.update(sitePages).set({ draft: docs[kind], draftRev: sql`${sitePages.draftRev} + 1`, draftUpdatedAt: sql`now()`, draftUpdatedBy: uid(), updatedAt: sql`now()` })
        .where(eq(sitePages.id, existing.id));
      await siteAudit(tx, 'site-page', existing.id, 'update', { starter: [null, theme] });
      out.created.push(existing.id);
      continue;
    }
    const nav = { header: (MENU_KINDS as readonly string[]).includes(kind), footer: kind !== 'home', order: i * 10 };
    out.created.push(await createPage(tx, { kind, title: CENTER_PAGE_TITLES[kind], draft: docs[kind], nav }));
  }
  const settings = await loadSettings(tx, true);
  const dto = settingsDto(settings);
  const next = starterSettings(dto, center, name, theme, { pristine: settings.draftRev === 1, overwrite, fresh: out.kept.length === 0 }, await starterDescriptionOf(tx, name, center.governorate));
  const changes = jsonChanges(dto as unknown as Record<string, unknown>, next as Record<string, unknown>);
  if (Object.keys(changes).length) {
    await tx.update(siteSettings).set({ ...next, draftRev: sql`${siteSettings.draftRev} + 1`, updatedAt: sql`now()`, updatedBy: uid() }).where(eq(siteSettings.id, 1));
    await siteAudit(tx, 'site-settings', 1, 'update', changes);
  }
  return out;
}

/**
 * The starter site of a center outside a request (the signup provisioning, once the center's database is migrated and
 * seeded): drafts only, idempotent, best effort for the caller (it throws; the caller logs and goes on).
 *   await generateStarterSite({ tenant, db })
 */
export async function generateStarterSite(
  target: { tenant: TenantRecord; db: TenantDb; platformDb?: PlatformDb }, opts: { themeKey?: SiteThemeKey; overwrite?: boolean } = {},
): Promise<CenterStarterResponse> {
  const c: ReqCtx = { kind: 'tenant', tenant: target.tenant, db: target.db, platformDb: target.platformDb ?? platformDb(), lang: 'ar', host: '' };
  return runWithContext(c, () => runInTx((tx) => buildStarterSite(tx, target.tenant, opts.themeKey ?? 'signal', opts.overwrite ?? false)));
}

/** How long generateStarterSiteFor() waits before its one retry (a connection refused or timed out under load). */
export const STARTER_RETRY_MS = 2_000;

type StarterPoolFactory = (dbName: string) => pg.Pool;
const privatePool: StarterPoolFactory = (dbName) =>
  new pg.Pool({ ...baseConn(), database: dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-site-starter' });
let starterPool: StarterPoolFactory = privatePool;
let starterRetryMs = STARTER_RETRY_MS;
const log = new Logger('SiteStarter');

/** Tests: the private connection's factory and the backoff (null: the defaults). */
export function setStarterConnectionForTests(o: { pool?: StarterPoolFactory; retryMs?: number } | null): void {
  starterPool = o?.pool ?? privatePool;
  starterRetryMs = o?.retryMs ?? STARTER_RETRY_MS;
}

/** One run: on the center's pool when it is open right now (no connection of its own), else one short private one. */
async function starterOnce(tenant: TenantRecord, opts: { themeKey?: SiteThemeKey }): Promise<CenterStarterResponse> {
  const lease = tenantPools().leaseIfOpen(tenant.dbName);
  if (lease) {
    try {
      return await generateStarterSite({ tenant, db: lease.db }, opts);
    } finally {
      lease.release();
    }
  }
  const pool = starterPool(tenant.dbName);
  guardPoolClients(pool, 'site-starter', { dbName: tenant.dbName });
  try {
    return await generateStarterSite({ tenant, db: drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) }, opts);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/**
 * generateStarterSite() for a center known by its id (the provisioning callback's one line): loads the `tenants` row
 * and works on the pool the provisioning just used (the seed's, still open: no new connection — the production
 * database's connection budget), else through ONE short private connection (closed after; the pool LRU untouched).
 * A failure (a connection refused or timed out under load) is retried ONCE after STARTER_RETRY_MS — sequentially, so
 * never two connections of its own at a time; the second failure throws (the caller logs it: never fails the signup).
 * null when the center does not exist or is not active.
 *   await this.callback(() => generateStarterSiteFor(t.row.id), t.row.id);
 */
export async function generateStarterSiteFor(tenantId: number, opts: { themeKey?: SiteThemeKey } = {}): Promise<CenterStarterResponse | null> {
  const [tenant] = await platformDb().select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant || tenant.status !== 'active') return null;
  try {
    return await starterOnce(tenant, opts);
  } catch (e) {
    log.warn({ msg: 'starter site failed, retrying once', tenantId, err: String((e as Error)?.message ?? e) });
    await new Promise((ok) => setTimeout(ok, starterRetryMs));
    return starterOnce(tenant, opts);
  }
}
