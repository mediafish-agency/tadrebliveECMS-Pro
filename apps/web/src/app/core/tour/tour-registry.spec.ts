/**
 * «الجولة الإرشادية» — the registry and coverage spec (docs/TOURS.md «The registry spec»). Every staff and portal tour
 * definition is checked against the code it describes, so a renamed test id, a missing translation or a new screen
 * without a tour fails here instead of silently breaking a tour:
 *  - ids: every definition's id is in TOUR_IDS (the API keeps only those), once; step ids unique; sane step counts;
 *  - anchors: every `anchors` / `ready` / `visible:` / `click:` test id is a value of a TID registry (TID, CHAT_TID,
 *    WA_TID, LRN_TID, LEARN_TID, PEOPLE_TID… — functions match their pattern);
 *  - texts: every key exists in AR and EN of the tour's scope (`tour` / `portal-tour`), within TOUR_LIMITS (title 40,
 *    text 160 characters), never «odoo»; both languages have the same keys (arabic-lint scans the AR file on its own:
 *    scripts/test/arabic-lint.spec.ts, and no-odoo-strings every value);
 *  - routes: every route pattern is a route of app.routes.ts, its lazy route files or the portal's;
 *  - coverage: every TENANT_MENU item, every center-settings section, every portal tab and every other screen of the
 *    plan (EXTRA_SCREENS) has a tour — except the ones still listed in PENDING_A / PENDING_B (each of those must still
 *    be uncovered: a package that covers one removes it from the list) and EXCLUDED (owner decisions).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as shared from '@ecms/shared';
import { TOUR_IDS, TOUR_LIMITS, WA_SETTINGS_SECTION, tourRouteScore, type TourDef, type TourStep } from '@ecms/shared';
import { TENANT_MENU } from '../layout/menu';
import { PORTAL_TAB_ICONS } from '../../features/portal/portal-tabs';
import { PORTAL_TOURS } from '../../features/portal/tour/defs';
import { STAFF_TOURS } from './defs';
import { LIST_INTRO_MODELS } from './defs/helpers';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const PUBLIC = join(APP, '../../public/i18n');

/* ------------------------------------------------------------------ coverage lists */

/**
 * Package A's own screens not written yet (emptied by Package A before it ships). Keys as in coverageTargets():
 * `menu:<item key>`, `settings:<section>`, `portal-tab:<tab>`, `screen:<name>`.
 */
const PENDING_A: readonly string[] = ['menu:pos'];

/**
 * Package B's screens (another branch writes them; Package B removes each entry as it covers it, and ends with an
 * empty list). A screen listed here that HAS a tour fails the spec, so the list never goes stale.
 */
const PENDING_B: readonly string[] = [
  // menu items
  'menu:notifications', 'menu:chat', 'menu:learning', 'menu:attendance', 'menu:reminders', 'menu:lms-subscriptions',
  'menu:lms-courses', 'menu:lms-settings', 'menu:settings', 'menu:announcements', 'menu:website',
  // center-settings sections
  'settings:identity', 'settings:contact', 'settings:whatsapp', 'settings:marks', 'settings:finance', 'settings:academic',
  'settings:domain', 'settings:users', 'settings:roles', 'settings:announcements', 'settings:lms', 'settings:subscription',
  'settings:portal', 'settings:whatsapp-business', 'settings:app', 'settings:reset',
  // portal tabs
  'portal-tab:overview', 'portal-tab:attendance', 'portal-tab:marks', 'portal-tab:exams', 'portal-tab:results',
  'portal-tab:schedule', 'portal-tab:lms', 'portal-tab:learning', 'portal-tab:money',
  // other screens
  'screen:import', 'screen:my-settings', 'screen:attendance-sheet', 'screen:subscription', 'screen:cards',
  'screen:learning-courses', 'screen:learning-course', 'screen:learning-lesson', 'screen:learning-quizzes',
  'screen:learning-quiz', 'screen:learning-bank', 'screen:learning-question', 'screen:learning-media',
  'screen:learning-grading', 'screen:learning-attempts', 'screen:learning-analysis', 'screen:learning-settings',
  'screen:learning-security',
  'screen:website-theme', 'screen:website-pages', 'screen:website-page', 'screen:website-teachers', 'screen:website-groups',
  'screen:website-settings',
  'screen:portal-home', 'screen:portal-devices', 'screen:portal-learn', 'screen:portal-learn-courses',
  'screen:portal-learn-course', 'screen:portal-learn-lesson', 'screen:portal-learn-quiz',
];

/** Never toured (owner, 2026-10-27): the kiosk is the students' device. */
const EXCLUDED: Readonly<Record<string, string>> = {
  'menu:kiosk': 'the self check-in device is used by students, not staff',
};

/** Screens outside the menu, by an example address and the surface whose tours cover it. */
const EXTRA_SCREENS: Readonly<Record<string, { url: string; surface: TourDef['surface'] }>> = {
  'student-form': { url: '/m/student/1', surface: 'staff' },
  'group-form': { url: '/m/group/1', surface: 'staff' },
  form: { url: '/m/teacher/1', surface: 'staff' },
  import: { url: '/m/student/import', surface: 'staff' },
  'my-settings': { url: '/settings/me', surface: 'staff' },
  'attendance-sheet': { url: '/attendance/1', surface: 'staff' },
  subscription: { url: '/subscription', surface: 'staff' },
  cards: { url: '/print/cards', surface: 'staff' },
  'learning-courses': { url: '/learning/courses', surface: 'staff' },
  'learning-course': { url: '/learning/courses/1', surface: 'staff' },
  'learning-lesson': { url: '/learning/lessons/1', surface: 'staff' },
  'learning-quizzes': { url: '/learning/quizzes', surface: 'staff' },
  'learning-quiz': { url: '/learning/quizzes/1', surface: 'staff' },
  'learning-bank': { url: '/learning/bank', surface: 'staff' },
  'learning-question': { url: '/learning/bank/questions/1', surface: 'staff' },
  'learning-media': { url: '/learning/media', surface: 'staff' },
  'learning-grading': { url: '/learning/grading', surface: 'staff' },
  'learning-attempts': { url: '/learning/quizzes/1/attempts', surface: 'staff' },
  'learning-analysis': { url: '/learning/quizzes/1/analysis', surface: 'staff' },
  'learning-settings': { url: '/learning/settings', surface: 'staff' },
  'learning-security': { url: '/learning/security', surface: 'staff' },
  'website-theme': { url: '/settings/website/theme', surface: 'staff' },
  'website-pages': { url: '/settings/website/pages', surface: 'staff' },
  'website-page': { url: '/settings/website/pages/1', surface: 'staff' },
  'website-teachers': { url: '/settings/website/teachers', surface: 'staff' },
  'website-groups': { url: '/settings/website/groups', surface: 'staff' },
  'website-settings': { url: '/settings/website/settings', surface: 'staff' },
  'portal-home': { url: '/portal', surface: 'portal' },
  'portal-devices': { url: '/portal/devices', surface: 'portal' },
  'portal-learn': { url: '/portal/learn', surface: 'portal' },
  'portal-learn-courses': { url: '/portal/learn/s/1', surface: 'portal' },
  'portal-learn-course': { url: '/portal/learn/s/1/c/1', surface: 'portal' },
  'portal-learn-lesson': { url: '/portal/learn/s/1/l/1', surface: 'portal' },
  'portal-learn-quiz': { url: '/portal/learn/s/1/q/1', surface: 'portal' },
};

/** A menu link that only redirects: the address it lands on. */
const MENU_REDIRECTS: Readonly<Record<string, string>> = { '/settings/center': '/settings/center/identity' };

/* ------------------------------------------------------------------ helpers */

const ALL: readonly TourDef[] = [...STAFF_TOURS, ...PORTAL_TOURS];
const scopeOf = (d: TourDef) => (d.surface === 'portal' ? 'portal-tour' : 'tour');
const json = (scope: string, lang: string) => JSON.parse(readFileSync(join(PUBLIC, scope, `${lang}.json`), 'utf8')) as Record<string, unknown>;
const I18N: Record<string, Record<string, Record<string, unknown>>> = {
  tour: { ar: json('tour', 'ar'), en: json('tour', 'en') },
  'portal-tour': { ar: json('portal-tour', 'ar'), en: json('portal-tour', 'en') },
};
const lookup = (obj: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
const leaves = (v: unknown, path = ''): string[] =>
  v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k)) : [path];

/** Every value of every exported `*_TID` registry of @ecms/shared: literal test ids and patterns of the functions. */
function tidRegistry(): { ids: Set<string>; patterns: RegExp[] } {
  const ids = new Set<string>();
  const patterns: RegExp[] = [];
  const SENTINEL = '\u0001';
  const walk = (v: unknown) => {
    if (typeof v === 'string') ids.add(v);
    else if (typeof v === 'function') {
      try {
        const out = (v as (...a: string[]) => unknown)(...Array.from({ length: Math.max(1, v.length) }, () => SENTINEL));
        if (typeof out === 'string') {
          const esc = out.split(SENTINEL).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
          patterns.push(new RegExp(`^${esc.join('.+')}$`));
        }
      } catch { /* not a test-id builder */ }
    } else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  for (const [name, value] of Object.entries(shared)) if (/_TID$/.test(name) || name === 'TID') walk(value);
  return { ids, patterns };
}
const REG = tidRegistry();
const isTid = (id: string) => REG.ids.has(id) || REG.patterns.some((re) => re.test(id));

/** Route patterns of the app: app.routes.ts and its lazy route files (prefix + path), and the portal's. */
function knownRoutes(): string[] {
  const files: [string, string][] = [
    ['app.routes.ts', ''],
    ['features/learning/learning.routes.ts', '/learning'],
    ['features/website/website.routes.ts', '/settings/website'],
    ['features/chat/chat.routes.ts', '/chat'],
    ['features/subscription/subscription.routes.ts', '/subscription'],
    ['features/portal/portal.routes.ts', '/portal'],
    ['features/portal/learn/learn.routes.ts', '/portal/learn'],
  ];
  const out = new Set<string>();
  for (const [file, prefix] of files) {
    for (const m of readFileSync(join(APP, file), 'utf8').matchAll(/\bpath: '([^']*)'/g)) {
      if (m[1] === '**') continue;
      out.add(`${prefix}/${m[1]}`.replace(/\/+$/, '') || '/');
    }
  }
  return [...out];
}
const ROUTES = knownRoutes();
const routeKnown = (pattern: string): boolean => {
  const segs = pattern.split('?')[0]!.split('/').filter(Boolean);
  return ROUTES.some((r) => {
    const rs = r.split('/').filter(Boolean);
    return rs.length === segs.length && rs.every((x, i) => x === segs[i] || x.startsWith(':') || (segs[i]!.startsWith(':') && x.startsWith(':')));
  });
};

/** The tids a step refers to: its anchors and its `visible:` / `click:` targets. */
const stepTids = (s: TourStep): string[] => [
  ...(s.anchors ?? []),
  ...(s.advanceOn?.startsWith('visible:') ? [s.advanceOn.slice(8)] : []),
  ...(s.before ?? []).filter((b) => b.startsWith('click:')).map((b) => b.slice(6)),
];

/** The text keys of a step, `{model}` expanded for every model with a list intro. */
const stepKeys = (s: TourStep): string[] => [s.title, s.text, ...(s.fallbackText ? [s.fallbackText] : [])]
  .flatMap((k) => (k.includes('{model}') ? LIST_INTRO_MODELS.map((m) => k.replace('{model}', m)) : [k]));

/** Every coverage target and whether a tour covers it. */
function coverageTargets(): { key: string; covered: boolean }[] {
  const out: { key: string; covered: boolean }[] = [];
  const covers = (surface: TourDef['surface'] | 'staff+pos', url: string, minScore = 0) => ALL.some((d) =>
    (surface === 'staff+pos' ? d.surface !== 'portal' : d.surface === surface) && d.kind === 'screen' && (tourRouteScore(d, url) ?? -1) >= minScore);
  for (const s of TENANT_MENU) {
    for (const i of s.items) {
      const url = MENU_REDIRECTS[i.link] ?? i.link;
      const model = /^\/m\/([^/]+)$/.exec(url)?.[1];
      // an engine list also needs the model's own intro line (tour.list.intro.<model>)
      const covered = covers('staff+pos', url) && (!model || (LIST_INTRO_MODELS as readonly string[]).includes(model));
      out.push({ key: `menu:${i.key}`, covered });
    }
  }
  for (const key of settingsSections()) out.push({ key: `settings:${key}`, covered: covers('staff', `/settings/center/${key}`, 30) });
  for (const tab of Object.keys(PORTAL_TAB_ICONS)) out.push({ key: `portal-tab:${tab}`, covered: covers('portal', `/portal/s/1?tab=${tab}`, 25) });
  for (const [name, s] of Object.entries(EXTRA_SCREENS)) {
    // a model's own form: a definition for that model (score 20: `m` + the model), the generic form for `form`
    const min = name.endsWith('-form') ? 20 : 0;
    out.push({ key: `screen:${name}`, covered: covers(s.surface, s.url, min) });
  }
  return out;
}

/** The center-settings sections: the page's own SECTIONS and the extra sections' registry slot. */
function settingsSections(): string[] {
  const page = readFileSync(join(APP, 'features/settings/center-settings.page.ts'), 'utf8');
  const own = [...page.slice(page.indexOf('const SECTIONS')).matchAll(/\{ key: '([a-z-]+)', icon:/g)].map((m) => m[1]!);
  const extra = [...readFileSync(join(APP, 'features/settings/center/extra-sections.ts'), 'utf8').matchAll(/^ {4}key: ([^,]+),$/gm)]
    .map((m) => (m[1] === 'WA_SETTINGS_SECTION' ? WA_SETTINGS_SECTION : m[1]!.replace(/'/g, '')));
  return [...own, ...extra];
}

/* ------------------------------------------------------------------ specs */

describe('«الجولة الإرشادية» registry', () => {
  it('every definition has a known id, once, and sound steps', () => {
    const ids = ALL.map((d) => d.id);
    expect(ids.filter((id) => !(TOUR_IDS as readonly string[]).includes(id))).toEqual([]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const d of ALL) {
      const steps = d.steps.map((s) => s.id);
      expect(steps.filter((id, i) => steps.indexOf(id) !== i), d.id).toEqual([]);
      expect(d.steps.length, d.id).toBeGreaterThanOrEqual(1);
      expect(d.steps.length, d.id).toBeLessThanOrEqual(d.kind === 'welcome' ? 16 : 12);
      expect(Number.isInteger(d.version) && d.version >= 1 && d.version <= TOUR_LIMITS.versionMax, d.id).toBe(true);
      if (d.kind === 'task') expect(d.steps.some((s) => s.advanceOn), d.id).toBe(true);
      if (d.extends) expect(ALL.some((b) => b.id === d.extends && b.surface === d.surface), d.id).toBe(true);
    }
    for (const d of STAFF_TOURS) expect(['staff', 'pos'], d.id).toContain(d.surface);
    for (const d of PORTAL_TOURS) expect(d.surface, d.id).toBe('portal');
  });

  it('every anchor is a test id of a TID registry', () => {
    const bad: string[] = [];
    for (const d of ALL) {
      if (d.ready && !isTid(d.ready)) bad.push(`${d.id} ready: ${d.ready}`);
      for (const s of d.steps) for (const tid of stepTids(s)) if (!isTid(tid)) bad.push(`${d.id}.${s.id}: ${tid}`);
    }
    expect(bad).toEqual([]);
  });

  it('every text exists in Arabic and English, within the limits, never «odoo»', () => {
    const bad: string[] = [];
    for (const d of ALL) {
      for (const s of d.steps) {
        for (const key of stepKeys(s)) {
          const optional = key !== s.title && s.fallbackText && key !== s.fallbackText; // a model's own intro may be missing
          for (const lang of ['ar', 'en']) {
            const v = lookup(I18N[scopeOf(d)]![lang]!, key);
            if (typeof v !== 'string' || !v.trim()) {
              if (!optional) bad.push(`${scopeOf(d)}/${lang}: ${key} missing`);
              continue;
            }
            const max = key === s.title ? TOUR_LIMITS.titleMax : TOUR_LIMITS.textMax;
            if (v.length > max) bad.push(`${scopeOf(d)}/${lang}: ${key} is ${v.length} > ${max}`);
            if (/odoo/i.test(v)) bad.push(`${scopeOf(d)}/${lang}: ${key} says odoo`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('both languages of each scope have the same keys', () => {
    for (const scope of ['tour', 'portal-tour']) {
      expect(leaves(I18N[scope]!['en']).sort(), scope).toEqual(leaves(I18N[scope]!['ar']).sort());
    }
  });

  it('every route pattern is a route of the app', () => {
    expect(ROUTES).toContain('/m/:model');
    expect(ROUTES).toContain('/portal/s/:id');
    const bad: string[] = [];
    for (const d of ALL) {
      if (!routeKnown(d.route)) bad.push(`${d.id}: ${d.route}`);
      for (const s of d.steps) if (s.advanceOn?.startsWith('route:') && !routeKnown(s.advanceOn.slice(6).replace(/\*/g, ':x'))) bad.push(`${d.id}.${s.id}: ${s.advanceOn}`);
    }
    expect(bad).toEqual([]);
  });

  it('every screen has a tour (PENDING_A / PENDING_B list the ones still to write; EXCLUDED the owner\'s exceptions)', () => {
    const targets = coverageTargets();
    const keys = targets.map((t) => t.key);
    const pending = new Set([...PENDING_A, ...PENDING_B]);
    // the lists name real targets only
    expect([...pending, ...Object.keys(EXCLUDED)].filter((k) => !keys.includes(k))).toEqual([]);
    // uncovered and not pending: a screen without a tour
    expect(targets.filter((t) => !t.covered && !pending.has(t.key) && !EXCLUDED[t.key]).map((t) => t.key)).toEqual([]);
    // covered but still pending: remove it from the list
    expect(targets.filter((t) => t.covered && pending.has(t.key)).map((t) => t.key)).toEqual([]);
  });

  it('the checks catch a bad definition (sanity)', () => {
    expect(isTid(shared.TID.cp.search)).toBe(true);
    expect(isTid(shared.TID.shell.navGroup('students'))).toBe(true);
    expect(isTid('no-such-test-id')).toBe(false);
    expect(routeKnown('/m/:model/:id')).toBe(true);
    expect(routeKnown('/settings/center/identity')).toBe(true);
    expect(routeKnown('/no/such/page')).toBe(false);
    expect(settingsSections()).toEqual(expect.arrayContaining(['identity', 'subscription', 'portal', 'whatsapp-business', 'app', 'reset']));
  });
});
