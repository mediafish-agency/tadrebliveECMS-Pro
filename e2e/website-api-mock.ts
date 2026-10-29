/**
 * A stand-in for A5's website API (API.website.*, docs/CONTRACTS.md «Phase 3 — step 0») in the browser, through
 * Playwright's request routing: the builder's e2e (e2e/website.spec.ts, part A) runs before A5 lands, against the
 * same DTOs, revisions and refusals the contract names. It is NOT the API: when A5's endpoints answer (anything but
 * 501), part B of the spec runs against them and this mock stays unused.
 *
 * What it keeps to (A5's behaviour as built on saas-a5; W5's report lists it):
 *  - settings and drafts are saved with `If-Match: "<draftRev>"`; none → 428 cms_if_match_required, another revision →
 *    409 cms_stale_draft; «تفعيل الموقع» off takes the site down at once; a canonical domain that is not a verified
 *    custom domain → 422 site_canonical_invalid;
 *  - a theme failing checkCenterTheme → 422 site_theme_contrast with the ThemeContrastIssue[] in `details`;
 *  - a draft save is parsed with the center catalog (422 cms_invalid_section) and stamped with stampGuardianConsents
 *    (the stored draft comes back in the answer); publish refuses required fields per offered language and missing
 *    consents (422 site_publish_invalid, CenterPublishIssue[] in `details`);
 *  - a custom page past 20 → 409 site_custom_pages_limit; a taken address → 409 cms_slug_taken; a fixed page cannot be
 *    deleted (409 site_page_fixed); consent-only problems → 422 site_consent_missing; POST publish `{rollback: true}`;
 *  - status carries `availability` and `canonicalDomain`; the teacher rows their `name` (L), the group rows theirs (a
 *    string); the inquiry prefill;
 *  - `/__preview/<token>` answers a small document with every section's `data-section-id`;
 *  - SEO-B: `GET seo` («جاهزية محركات البحث»: a center that still has everything to do), the 320 px thumbnail backfill
 *    (`GET media/:id/thumb` a small PNG, `POST` the row with its 320 variant).
 */
import type { BrowserContext, Page, Route } from '@playwright/test';
import {
  CENTER_PAGE_KINDS, CENTER_PAGE_TITLES, CENTER_SEO_CHECKS, CENTER_SITE_LIMITS, DEFAULT_CENTER_SITE_SETTINGS, SITE_THEMES, centerMissingRequired, checkCenterTheme, consentIssues,
  isCenterSlug, newCenterSection, parseCenterPageDoc, stampGuardianConsents,
  type CenterMediaDto, type CenterPageDoc, type CenterPageKind, type CenterPublishIssue, type CenterSection, type CenterSitePageDto,
  type CenterSitePageListItem, type CenterSiteSettingsDto, type CenterSiteStatus, type CmsVersionDto, type GroupPublicDto, type L, type TeacherProfileDto,
} from '@ecms/shared';

const l = (ar: string, en = ''): L => ({ ar, en });
/** a 1×1 PNG (the thumbnail backfill's source in the mock) */
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const now = () => new Date().toISOString();
const emptySeo = () => ({ title: l(''), description: l(''), ogImageMediaId: null, noindex: false });

export interface MockSite {
  origin: string;
  settings: CenterSiteSettingsDto;
  status: CenterSiteStatus;
  pages: Map<number, CenterSitePageDto & { publishedAt: string | null; versions: (CmsVersionDto & { doc: CenterPageDoc })[] }>;
  media: CenterMediaDto[];
  teachers: TeacherProfileDto[];
  groups: GroupPublicDto[];
  /** verified custom domains the canonical check accepts */
  verifiedDomains: string[];
  /** the next draft save of this page answers 409 (another editor saved in between) */
  conflictOn: Set<number>;
  /** every request the mock answered: `METHOD path` */
  calls: string[];
  /** the user id the stamps carry */
  userId: number;
  seq: number;
  /** the record names of the teachers / groups (A5's list rows carry them) */
  names: { teachers: Map<number, string>; groups: Map<number, string> };
  /** GET inquiries/:id/prefill answers (SiteInquiryStudentPrefill), by inquiry id */
  prefills: Map<number, unknown>;
  /** availability of the site to visitors (a suspended / locked center) */
  availability: { available: boolean; reason: 'suspended' | 'locked' | null };
  /** Phase 9 item 20 (p9-fix): the `warnings` the next site publishes answer (absent / [] = none: the answer of before) */
  publishWarnings?: CenterPublishIssue[];
}

export interface MockSeed {
  origin: string;
  teachers?: { id: number; name: string }[];
  groups?: { id: number; name: string }[];
  userId?: number;
  verifiedDomains?: string[];
}

export function createMockSite(seed: MockSeed): MockSite {
  const t = now();
  return {
    origin: seed.origin,
    settings: { ...structuredClone(DEFAULT_CENTER_SITE_SETTINGS), draftRev: 1, updatedAt: t },
    status: {
      enabled: false, published: false, siteVersion: null, publishedAt: null, dataRefreshedAt: null, payloadBytes: null, url: seed.origin,
      media: { usedBytes: 0, maxBytes: CENTER_SITE_LIMITS.mediaQuotaBytes, usedCount: 0, maxCount: CENTER_SITE_LIMITS.mediaQuotaCount },
      availability: { available: true, reason: null }, canonicalDomain: null,
    },
    pages: new Map(),
    media: [],
    teachers: (seed.teachers ?? []).map((x, i) => ({
      teacherId: x.id, name: l(x.name), visible: false, slug: '', displayName: l(x.name), headline: l(''), bio: l(''), photoMediaId: null, photoConsent: false,
      photoConsentAt: null, photoConsentBy: null, qualifications: [], yearsExperience: null, sort: i, updatedAt: null,
    })),
    groups: (seed.groups ?? []).map((x, i) => ({
      groupId: x.id, name: x.name, visible: false, slug: '', title: l(x.name), description: l(''), coverMediaId: null, showFee: null, sort: i, updatedAt: null,
    })),
    verifiedDomains: seed.verifiedDomains ?? [],
    conflictOn: new Set(),
    calls: [],
    userId: seed.userId ?? 1,
    seq: 100,
    names: { teachers: new Map((seed.teachers ?? []).map((x) => [x.id, x.name])), groups: new Map((seed.groups ?? []).map((x) => [x.id, x.name])) },
    prefills: new Map(),
    availability: { available: true, reason: null },
  };
}

/* ---------------------------------------------------------------- the starter site */

function starterDoc(kind: CenterPageKind, centerName: string): CenterPageDoc {
  let n = 0;
  const id = () => `s${kind.replace(/[^a-z]/g, '')}${String(++n).padStart(4, '0')}`.slice(0, 24).padEnd(6, '0');
  const sec = <T extends CenterSection['type']>(type: T, patch: (d: Record<string, unknown>) => void = () => undefined): CenterSection => {
    const s = newCenterSection(type, id()) as CenterSection;
    patch(s.data as Record<string, unknown>);
    return s;
  };
  const sections: CenterSection[] = [];
  if (kind === 'home') {
    sections.push(
      sec('hero', (d) => { d['title'] = l(`${centerName}: طريقك إلى التفوق`, 'Your way to excellence'); d['subtitle'] = l('مجموعات صغيرة ومتابعة أسبوعية لكل طالب.', 'Small groups and weekly follow-up.'); }),
      sec('courses', (d) => { d['limit'] = 6; }),
      sec('teachers', (d) => { d['limit'] = 3; }),
      sec('contact'),
      sec('inquiry-form'),
    );
  } else if (kind === 'about') sections.push(sec('about', (d) => { d['body'] = l(`${centerName} مركز تعليمي يقدم مجموعات للمرحلتين الإعدادية والثانوية.`, ''); }));
  else if (kind === 'courses') sections.push(sec('courses'));
  else if (kind === 'teachers') sections.push(sec('teachers'));
  else if (kind === 'schedule') sections.push(sec('schedule'));
  else if (kind === 'contact') sections.push(sec('contact'), sec('inquiry-form', (d) => { d['form'] = 'inquiry'; }));
  else if (kind === 'register') sections.push(sec('inquiry-form'));
  return { sections, seo: emptySeo() };
}

/* ---------------------------------------------------------------- helpers */

function listItem(p: CenterSitePageDto & { publishedAt: string | null }): CenterSitePageListItem {
  const { draft: _d, draftUpdatedBy: _b, ...rest } = p;
  void _d; void _b;
  return { ...rest, publishedAt: p.publishedAt };
}

function newPage(site: MockSite, kind: CenterPageKind, slug: string, title: L, doc: CenterPageDoc) {
  const id = ++site.seq;
  const page = {
    id, slug, kind, title, nav: { header: kind !== 'custom' && kind !== 'register', footer: false, order: CENTER_PAGE_KINDS.indexOf(kind) }, langs: ['ar' as const],
    draft: doc, draftRev: 1, draftUpdatedAt: now(), draftUpdatedBy: site.userId, publishedVersionId: null, publishedVersionNo: null,
    status: 'draft' as const, publishState: 'draft' as const, publishedAt: null, versions: [],
  };
  site.pages.set(id, page);
  return page;
}

function publishIssues(page: CenterSitePageDto): CenterPublishIssue[] {
  const out: CenterPublishIssue[] = [];
  for (const lang of page.langs) if (!page.title[lang].trim()) out.push({ sectionId: null, path: 'title', lang, code: 'required' });
  for (const s of page.draft.sections) {
    if (page.langs.every((lang) => s.hidden?.[lang])) continue;
    for (const lang of page.langs) for (const path of centerMissingRequired(s, lang)) out.push({ sectionId: s.id, path, lang, code: 'required' });
    for (const path of consentIssues(s)) out.push({ sectionId: s.id, path, lang: null, code: 'consent_missing' });
  }
  return out;
}

function refreshPublished(site: MockSite): void {
  const home = [...site.pages.values()].find((p) => p.kind === 'home' && p.status !== 'archived');
  site.status.published = site.settings.enabled && !!home?.publishedVersionNo;
  site.status.enabled = site.settings.enabled;
}

function previewHtml(page: CenterSitePageDto, lang: 'ar' | 'en'): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const title = (d: Record<string, unknown>) => (d['title'] as L | undefined)?.[lang] || (d['title'] as L | undefined)?.ar || '';
  const body = page.draft.sections.filter((s) => !s.hidden?.[lang]).map((s) =>
    `<section data-section-id="${esc(s.id)}" style="padding:32px 20px;border-bottom:1px solid #eee"><small style="color:#888">${esc(s.type)}</small><h2 style="margin:4px 0 0">${esc(title(s.data as Record<string, unknown>))}</h2></section>`).join('');
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(page.title.ar)}</title></head>`
    + `<body style="margin:0;font-family:system-ui,sans-serif"><header style="padding:14px 20px;background:#1f3a68;color:#fff">${esc(page.title[lang] || page.title.ar)}</header>${body}</body></html>`;
}

/* ---------------------------------------------------------------- the router */

type Json = Record<string, unknown>;

export async function installWebsiteMock(target: Page | BrowserContext, site: MockSite): Promise<void> {
  await target.route((url) => /^\/(?:api\/website(?:\/|$)|__preview\/)/.test(url.pathname), (route) => handle(route, site));
}

async function handle(route: Route, site: MockSite): Promise<void> {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname;
  const method = req.method();
  site.calls.push(`${method} ${path}`);
  const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const refuse = (status: number, code: string, details?: unknown) =>
    json(status, { statusCode: status, code, message: { ar: code, en: code }, ...(details !== undefined ? { details } : {}) });
  const body = (): Json => { try { return (req.postDataJSON() ?? {}) as Json; } catch { return {}; } };
  const rev = (): number | null => { const m = /"(\d+)"/.exec(req.headers()['if-match'] ?? ''); return m ? Number(m[1]) : null; };

  // the editor's preview document
  const pv = /^\/__preview\/(.+)$/.exec(path);
  if (pv) {
    const pageId = Number(pv[1]!.split('.')[1]);
    const page = site.pages.get(pageId);
    if (!page) return route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404</title>' });
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: previewHtml(page, url.searchParams.get('lang') === 'en' ? 'en' : 'ar') });
  }

  const p = path.replace(/^\/api\/website/, '');
  let m: RegExpExecArray | null;

  if (p === '/status' && method === 'GET') {
    refreshPublished(site);
    const used = site.media.reduce((n, x) => n + x.bytes, 0);
    return json(200, {
      ...site.status, media: { ...site.status.media, usedBytes: used, usedCount: site.media.length },
      availability: site.availability, canonicalDomain: site.settings.canonicalDomain,
      url: site.settings.canonicalDomain ? `https://${site.settings.canonicalDomain}` : site.origin,
    });
  }
  if (p === '/settings') {
    if (method === 'GET') return json(200, site.settings);
    if (method === 'PUT') {
      if (rev() === null) return refuse(428, 'cms_if_match_required');
      if (rev() !== site.settings.draftRev) return refuse(409, 'cms_stale_draft');
      const b = body() as Partial<CenterSiteSettingsDto>;
      if (b.themeKey !== undefined || b.tokens !== undefined) {
        const check = checkCenterTheme(b.themeKey ?? site.settings.themeKey, b.tokens ?? site.settings.tokens);
        if (!check.ok) return refuse(422, 'site_theme_contrast', check.issues);
      }
      if (b.canonicalDomain && !site.verifiedDomains.includes(b.canonicalDomain)) return refuse(422, 'site_canonical_invalid');
      site.settings = { ...site.settings, ...b, draftRev: site.settings.draftRev + 1, updatedAt: now() };
      refreshPublished(site);
      return json(200, site.settings);
    }
  }
  if (p === '/publish' && method === 'POST') {
    const home = [...site.pages.values()].find((x) => x.kind === 'home' && x.status !== 'archived');
    if (site.settings.enabled && !home?.publishedVersionNo && !body()['rollback']) {
      return refuse(422, 'site_publish_invalid', { issues: [{ sectionId: null, path: 'pages.home', lang: null, code: 'required' }] });
    }
    refreshPublished(site);
    site.status.siteVersion = (site.status.siteVersion ?? 0) + 1;
    site.status.publishedAt = now();
    site.status.dataRefreshedAt = now();
    site.status.payloadBytes = 4096;
    return json(200, {
      versionNo: 0, publishedAt: site.status.publishedAt, siteVersion: site.status.siteVersion, payloadBytes: 4096,
      ...(site.publishWarnings?.length ? { warnings: site.publishWarnings } : {}),
    });
  }
  if (p === '/starter' && method === 'POST') {
    const b = body();
    const created: number[] = [];
    const kept: number[] = [];
    for (const kind of CENTER_PAGE_KINDS.filter((k): k is Exclude<CenterPageKind, 'custom'> => k !== 'custom')) {
      const have = [...site.pages.values()].find((x) => x.kind === kind && x.status !== 'archived');
      if (have && !b['overwrite']) { kept.push(have.id); continue; }
      const doc = starterDoc(kind, 'المركز');
      if (have) { have.draft = doc; have.draftRev++; kept.push(have.id); } else created.push(newPage(site, kind, '', CENTER_PAGE_TITLES[kind], doc).id);
    }
    // A5: the theme (with its own colours, corners and font) while the settings were never saved, or with `overwrite`
    if (typeof b['themeKey'] === 'string' && (site.settings.draftRev === 1 || b['overwrite'])) {
      const key = b['themeKey'] as CenterSiteSettingsDto['themeKey'];
      const t = SITE_THEMES[key].tokens;
      site.settings = { ...site.settings, themeKey: key, tokens: { primary: t.primary, accent: t.accent, radius: t.radius, fontPair: t.fontPair }, draftRev: site.settings.draftRev + 1 };
    }
    return json(200, { created, kept });
  }
  if (p === '/pages') {
    if (method === 'GET') return json(200, [...site.pages.values()].filter((x) => x.status !== 'archived').map(listItem));
    if (method === 'POST') {
      const b = body() as { kind: CenterPageKind; slug?: string; title: L };
      if (b.kind === 'custom') {
        if (!isCenterSlug(b.slug)) return refuse(422, 'cms_slug_invalid');
        const custom = [...site.pages.values()].filter((x) => x.kind === 'custom' && x.status !== 'archived');
        if (custom.length >= CENTER_SITE_LIMITS.maxCustomPages) return refuse(409, 'site_custom_pages_limit');
        if (custom.some((x) => x.slug === b.slug)) return refuse(409, 'cms_slug_taken');
      } else if ([...site.pages.values()].some((x) => x.kind === b.kind && x.status !== 'archived')) return refuse(409, 'cms_slug_taken');
      const page = newPage(site, b.kind, b.kind === 'custom' ? b.slug! : '', b.title, { sections: [], seo: emptySeo() });
      return json(201, page);
    }
  }
  if ((m = /^\/pages\/(\d+)$/.exec(p)) && method === 'DELETE') {
    const page = site.pages.get(Number(m[1]));
    if (!page) return refuse(404, 'cms_not_found');
    if (page.kind !== 'custom') return refuse(409, 'site_page_fixed');
    page.status = 'archived';
    return route.fulfill({ status: 204 });
  }
  if ((m = /^\/pages\/(\d+)\/(draft|publish|versions|preview-token|share-link)$/.exec(p)) || (m = /^\/pages\/(\d+)\/versions\/(\d+)\/restore$/.exec(p))) {
    const page = site.pages.get(Number(m[1]));
    if (!page) return refuse(404, 'cms_not_found');
    const what = /restore$/.test(p) ? 'restore' : m[2]!;
    if (what === 'draft' && method === 'GET') return json(200, page);
    if (what === 'draft' && method === 'PUT') {
      if (rev() === null) return refuse(428, 'cms_if_match_required');
      if (rev() !== page.draftRev || site.conflictOn.delete(page.id)) return refuse(409, 'cms_stale_draft');
      const b = body() as { draft: unknown; title?: L; nav?: CenterSitePageDto['nav']; langs?: ('ar' | 'en')[]; slug?: string };
      const parsed = parseCenterPageDoc(b.draft);
      if (!parsed.success) return refuse(422, 'cms_invalid_section', { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
      page.draft = stampGuardianConsents(parsed.data, page.draft, site.userId, now());
      if (b.title) page.title = b.title;
      if (b.nav) page.nav = b.nav;
      if (b.langs) page.langs = b.langs;
      if (b.slug !== undefined && page.kind === 'custom') page.slug = b.slug;
      page.draftRev++;
      page.draftUpdatedAt = now();
      if (page.publishState === 'published') page.publishState = 'changed';
      return json(200, { draftRev: page.draftRev, draftUpdatedAt: page.draftUpdatedAt, draft: page.draft });
    }
    if (what === 'publish' && method === 'POST') {
      const b = body();
      if (b['draftRev'] !== page.draftRev) return refuse(409, 'cms_stale_draft');
      const issues = publishIssues(page);
      if (issues.length) return refuse(422, issues.every((i) => i.code === 'consent_missing') ? 'site_consent_missing' : 'site_publish_invalid', { issues });
      const versionNo = (page.publishedVersionNo ?? 0) + 1;
      const at = now();
      page.versions.unshift({ id: ++site.seq, versionNo, publishedAt: at, publishedBy: site.userId, publishedByName: null, note: (b['note'] as string | null) ?? null, doc: structuredClone(page.draft) });
      page.publishedVersionNo = versionNo;
      page.publishedVersionId = page.versions[0]!.id;
      page.publishedAt = at;
      page.status = 'published';
      page.publishState = 'published';
      refreshPublished(site);
      site.status.siteVersion = (site.status.siteVersion ?? 0) + 1;
      site.status.publishedAt = at;
      site.status.dataRefreshedAt = at;
      return json(200, { versionNo, publishedAt: at, siteVersion: site.status.siteVersion, payloadBytes: 4096 });
    }
    if (what === 'versions' && method === 'GET') return json(200, page.versions.map(({ doc: _doc, ...v }) => { void _doc; return v; }));
    if (what === 'restore' && method === 'POST') {
      const v = page.versions.find((x) => x.versionNo === Number(m![2]));
      if (!v) return refuse(404, 'cms_not_found');
      page.draft = structuredClone(v.doc);
      page.draftRev++;
      page.publishState = 'changed';
      return json(200, page);
    }
    if ((what === 'preview-token' || what === 'share-link') && method === 'POST') {
      const token = `w5mock.${page.id}.${Date.now().toString(36)}`;
      return json(200, { token, url: `/__preview/${token}`, expiresAt: new Date(Date.now() + (what === 'share-link' ? 86_400_000 : 300_000)).toISOString() });
    }
  }
  if (p === '/media') {
    if (method === 'GET') {
      const before = Number(url.searchParams.get('before') ?? 0) || Infinity;
      const q = url.searchParams.get('q') ?? '';
      return json(200, site.media.filter((x) => x.id < before && (!q || x.alt.ar.includes(q) || x.alt.en.includes(q))).slice(0, 60));
    }
    if (method === 'POST') {
      const id = ++site.seq;
      const metaText = /name="meta"\r\n\r\n([^\r]*)/.exec(req.postDataBuffer()?.toString('utf8') ?? '')?.[1] ?? '{}';
      const meta = JSON.parse(metaText) as { alt?: L; focal?: { x: number; y: number } | null };
      const row = mediaRow(id, meta.alt ?? l(''), meta.focal ?? null);
      site.media.unshift(row);
      return json(201, row);
    }
  }
  if (p === '/seo' && method === 'GET') {
    const checks = CENTER_SEO_CHECKS.map((key) => ({ key, ok: key === 'published' ? site.status.published : false, ...(key === 'domain' || key === 'english' ? { advice: true } : {}) }));
    return json(200, { checks, score: 0 });
  }
  if ((m = /^\/media\/(\d+)\/thumb$/.exec(p))) {
    const row = site.media.find((x) => x.id === Number(m![1]));
    if (!row) return refuse(404, 'cms_not_found');
    if (method === 'GET') return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(TINY_PNG, 'base64') });
    if (method === 'POST') {
      row.variants = [{ ...row.variants[0]!, w: 320, h: 320 }, ...row.variants.filter((v) => v.w !== 320)];
      return json(200, row);
    }
  }
  if (p === '/media/youtube-poster' && method === 'POST') {
    const row = { ...mediaRow(++site.seq, l('صورة غلاف الفيديو', 'Video poster'), null), source: 'youtube_poster' as const };
    site.media.unshift(row);
    return json(201, row);
  }
  if ((m = /^\/media\/(\d+)$/.exec(p))) {
    const i = site.media.findIndex((x) => x.id === Number(m![1]));
    if (i < 0) return refuse(404, 'cms_not_found');
    if (method === 'PATCH') { site.media[i] = { ...site.media[i]!, ...(body() as Partial<CenterMediaDto>) }; return json(200, site.media[i]); }
    if (method === 'DELETE') { site.media.splice(i, 1); return route.fulfill({ status: 204 }); }
  }
  if (p === '/teachers' && method === 'GET') return json(200, site.teachers.map((x) => ({ ...x, name: l(site.names.teachers.get(x.teacherId) ?? '') })));
  if ((m = /^\/teachers\/(\d+)$/.exec(p))) {
    const i = site.teachers.findIndex((x) => x.teacherId === Number(m![1]));
    if (i < 0) return refuse(404, 'cms_not_found');
    if (method === 'GET') return json(200, site.teachers[i]);
    if (method === 'PUT') {
      const b = body() as Partial<TeacherProfileDto>;
      if (b.slug !== undefined && b.slug !== '' && !isCenterSlug(b.slug)) return refuse(422, 'cms_slug_invalid');
      if (b.slug && site.teachers.some((x, j) => j !== i && x.slug === b.slug)) return refuse(409, 'cms_slug_taken');
      const prev = site.teachers[i]!;
      const next = { ...prev, ...b, updatedAt: now() };
      const consent = !!next.photoMediaId && next.photoConsent;
      next.photoConsent = consent;
      if (!consent) { next.photoConsentAt = null; next.photoConsentBy = null; }
      else if (!prev.photoConsent || prev.photoMediaId !== next.photoMediaId) { next.photoConsentAt = now(); next.photoConsentBy = site.userId; }
      site.teachers[i] = next;
      return json(200, next);
    }
  }
  if (p === '/groups' && method === 'GET') return json(200, site.groups.map((x) => ({ ...x, name: site.names.groups.get(x.groupId) ?? '' })));
  if ((m = /^\/inquiries\/(\d+)\/prefill$/.exec(p)) && method === 'GET') {
    const pre = site.prefills.get(Number(m[1]));
    return pre ? json(200, pre) : refuse(404, 'cms_not_found');
  }
  if ((m = /^\/groups\/(\d+)$/.exec(p))) {
    const i = site.groups.findIndex((x) => x.groupId === Number(m![1]));
    if (i < 0) return refuse(404, 'cms_not_found');
    if (method === 'GET') return json(200, site.groups[i]);
    if (method === 'PUT') {
      const b = body() as Partial<GroupPublicDto>;
      if (b.slug !== undefined && b.slug !== '' && !isCenterSlug(b.slug)) return refuse(422, 'cms_slug_invalid');
      site.groups[i] = { ...site.groups[i]!, ...b, updatedAt: now() };
      return json(200, site.groups[i]);
    }
  }
  return refuse(501, 'not_implemented');
}

function mediaRow(id: number, alt: L, focal: { x: number; y: number } | null): CenterMediaDto {
  const variant = { w: 512, h: 512, sha256: `${id}`.padStart(64, '0'), bytes: 20_000, path: '/brand/mark-512.png', mime: 'image/png' as const };
  return { id, sha256: variant.sha256, mime: 'image/png', width: 512, height: 512, bytes: 20_000, variants: [variant], ogVariant: null, alt, focal, source: 'upload', createdAt: now(), usage: 0 };
}
