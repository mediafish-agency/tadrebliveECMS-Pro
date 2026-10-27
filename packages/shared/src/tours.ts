/**
 * «الجولة الإرشادية» — first-time guided tours on every screen, and the guided setup «ابدأ مركزك خطوة بخطوة»
 * (docs/TOURS.md: how to add a tour). This file is the CONTRACT shared by:
 *  - the framework-free engine (packages/client/src/tour/: the runner and the DOM overlay, staff app and portal);
 *  - the staff wrapper (apps/web/src/app/core/tour/: TourService, TourTrigger, the «؟» menu) and its definitions
 *    (apps/web/src/app/core/tour/defs/*.ts, a lazy chunk), texts in the i18n scope `tour`;
 *  - the portal's definitions (apps/web/src/app/features/portal/tour/defs.ts), texts in the scope `portal-tour`;
 *  - the API: UserSettings.tours (PATCH API.settings.me) and portal_identities.tours (PATCH API.portal.tours), both
 *    bounded by normalizeTourState / mergeTourState below (unknown tour ids are dropped, at most TOUR_LIMITS.seenMax).
 *
 * A tour is DATA: steps anchored on `data-testid` values taken from the TID registries (TID, CHAT_TID, WA_TID, LRN_TID,
 * PEOPLE_TID…), so a renamed test id fails the registry spec (core/tour/tour-registry.spec.ts) instead of silently
 * breaking a tour. Texts are i18n keys; by default `<tourId>.<stepId>.title` / `.text` (defineTour fills them).
 */

/* ------------------------------------------------------------------ ids */

/**
 * Every tour id, staff and portal (append-only: the API keeps the `seen` state of these ids only, so a definition whose
 * id is missing here would run again on every visit — the registry spec fails first). Grouped by owner package.
 */
export const TOUR_IDS = [
  // Package A: the welcome, the dashboard, the generic engine list and form (+ student and group), the POS
  'welcome', 'dashboard', 'list', 'form', 'form-student', 'form-group', 'pos',
  // Package A: «أرني كيف» — one task tour per ONBOARDING_STEPS key (`task-<key>`)
  'task-logo', 'task-teacher', 'task-group', 'task-students', 'task-cards', 'task-attendance', 'task-payment',
  // Package B: model forms (the generic `form` steps first, then the model's own: TourDef.extends = 'form')
  'form-exam', 'form-teacher', 'form-payment-plan', 'form-enrollment', 'form-refund', 'form-site-inquiry',
  // Package B: attendance and messages
  'attendance-day', 'attendance-sheet', 'attendance-log', 'reminders', 'notifications', 'chat',
  // Package B: data and settings
  'import', 'my-settings', 'settings',
  'settings-identity', 'settings-contact', 'settings-whatsapp', 'settings-marks', 'settings-finance', 'settings-academic',
  'settings-domain', 'settings-users', 'settings-roles', 'settings-announcements', 'settings-lms', 'settings-subscription',
  'settings-portal', 'settings-whatsapp-business', 'settings-app', 'settings-reset',
  'subscription', 'cards',
  // Package B: «التعلّم»
  'learning', 'learning-courses', 'learning-course', 'learning-lesson', 'learning-quizzes', 'learning-quiz',
  'learning-bank', 'learning-question', 'learning-media', 'learning-grading', 'learning-attempts', 'learning-analysis',
  'learning-settings', 'learning-security',
  // Package B: LMS integration
  'lms-courses', 'lms-subscriptions',
  // Package B: the website builder
  'website', 'website-theme', 'website-pages', 'website-page', 'website-teachers', 'website-groups', 'website-settings',
  // Package B: the student and guardian portal (surface 'portal', scope `portal-tour`)
  'portal-welcome', 'portal-home', 'portal-devices',
  'portal-tab-overview', 'portal-tab-attendance', 'portal-tab-marks', 'portal-tab-exams', 'portal-tab-results',
  'portal-tab-schedule', 'portal-tab-lms', 'portal-tab-learning', 'portal-tab-money',
  'portal-learn', 'portal-learn-courses', 'portal-learn-course', 'portal-learn-lesson', 'portal-learn-quiz',
] as const;
export type TourId = (typeof TOUR_IDS)[number];

const TOUR_ID_SET: ReadonlySet<string> = new Set(TOUR_IDS);
export const isTourId = (id: unknown): id is TourId => typeof id === 'string' && TOUR_ID_SET.has(id);

/* ------------------------------------------------------------------ definitions */

/** Where a tour runs: the staff app's shell, the full-screen reception screen (/pos), the student and guardian portal. */
export type TourSurface = 'staff' | 'pos' | 'portal';

/**
 * The card's side of the target. `auto` (the default) takes the side with the most room; `start` / `end` are logical
 * (mirrored in RTL); `center` = a centered card with no target ring (also every step without a visible anchor).
 */
export type TourPlacement = 'auto' | 'top' | 'bottom' | 'start' | 'end' | 'center';

/**
 * Done before a step is shown (in order), by the surface's wrapper:
 *  - `open-drawer` / `close-drawer`: the phone's side drawer (nothing on a desktop);
 *  - `open-group:<section>`: the side menu's accordion group of that MenuSection key (and the drawer on a phone);
 *  - `close-overlays`: any open dropdown, menu or dialog of the page (Escape);
 *  - `click:<testid>`: clicks that element once it is visible (e.g. a tab), skipped when it never shows.
 */
export type TourBeforeAction = 'open-drawer' | 'close-drawer' | 'close-overlays' | `open-group:${string}` | `click:${string}`;

/**
 * A task step («أرني كيف») waits for the user's real action instead of «التالي»:
 *  - `click`: a click inside the step's anchor;
 *  - `route:<pattern>`: the address reaches the pattern (`/m/group/:id`; `:id` = digits only, `*` = any segment);
 *  - `visible:<testid>`: that element becomes visible (a saved message, a result line).
 * While a task step waits, the dim layer lets clicks through to the target; leaving the path pauses the tour
 * («استكمال الجولة»).
 */
export type TourAdvance = 'click' | `route:${string}` | `visible:${string}`;

/**
 * Center features a tour or a step can depend on (the wrapper reads them from the boot): `chat` the WhatsApp inbox,
 * `whatsapp` WhatsApp Business at all, `learning` «التعلّم», `portal` the portal is open, `website` the center's
 * website, `app` the mobile app, `lms` the LMS integration is configured.
 */
export type TourFeature = 'chat' | 'whatsapp' | 'learning' | 'portal' | 'website' | 'app' | 'lms';

/** `skip` = not on a phone (< 600 px wide); `only` = on a phone only (its own anchors, e.g. the mobile cards). */
export type TourPhone = 'skip' | 'only';

export interface TourStep {
  /** unique in its tour; also the i18n key's middle part (`<tourId>.<id>.title`) */
  id: string;
  /**
   * `data-testid` values (TID constants, never literals): the FIRST VISIBLE one is the target. The runner waits for it
   * (MutationObserver) and skips the step after TOUR_LIMITS.anchorWaitMs. Empty / absent = a centered card.
   */
  anchors?: readonly string[];
  /** i18n keys in the tour's scope (default `<tourId>.<stepId>.title` / `.text`); `{model}` is replaced by the model */
  title: string;
  text: string;
  /** used when `text` (after `{model}`) has no translation, e.g. the generic list intro for a model without its own line */
  fallbackText?: string;
  placement?: TourPlacement;
  before?: readonly TourBeforeAction[];
  /** a task step: see TourAdvance */
  advanceOn?: TourAdvance;
  /** any of these permissions (the staff menu's check, navCan: teacher-limited users never get money / site / lms) */
  perms?: readonly string[];
  /** every one of these center features is on */
  features?: readonly TourFeature[];
  /** the center owner only */
  ownerOnly?: boolean;
  phone?: TourPhone;
}

export type TourKind = 'welcome' | 'screen' | 'task';

export interface TourDef {
  id: TourId;
  /** bump to change a tour; it shows again by itself only when `reshow` is set */
  version: number;
  surface: TourSurface;
  kind: TourKind;
  /**
   * The address the tour belongs to: Angular-style segments (`/m/:model/:id`, `/settings/center/identity`,
   * `/portal/s/:id?tab=marks`): `:id` = a record id (digits, or `new`), any other `:x` = any one segment, a query part
   * must match exactly. The most specific matching
   * definition wins (literal segments beat `:x`, a `model` beats none). Under the `/admin` base the path is the router's.
   */
  route: string;
  /** with `/m/:model…`: this model only (e.g. 'student'); absent = every model */
  model?: string;
  /** the tour shows its steps on top of a base tour's: the base's steps first while the base is not seen (or on replay) */
  extends?: TourId;
  /** any of these permissions (navCan); steps add their own */
  perms?: readonly string[];
  features?: readonly TourFeature[];
  ownerOnly?: boolean;
  /** «اقرأ الدليل الكامل»: the help article's path on the platform site, e.g. '/help/students' */
  help?: string;
  /** show again by itself after a version bump */
  reshow?: boolean;
  /** starts by itself the first time (default: true for `screen`, false for `task`; the welcome has its own rule) */
  auto?: boolean;
  /**
   * The element whose visibility means the page is ready (the auto start waits for it; default: the first step's
   * first anchor). A page whose data never comes simply never auto-starts.
   */
  ready?: string;
  /** a task tour: the onboarding step it completes («أرني كيف») */
  task?: string;
  steps: readonly TourStep[];
}

/** A step as written in a definition file: the keys default to `<tourId>.<stepId>.title|text`. */
export type TourStepInput = Omit<TourStep, 'title' | 'text'> & { title?: string; text?: string };
export type TourDefInput = Omit<TourDef, 'steps'> & { steps: readonly TourStepInput[] };

/** Fills each step's default i18n keys (`<tourId>.<stepId>.title` / `.text`). */
export function defineTour(def: TourDefInput): TourDef {
  return {
    ...def,
    steps: def.steps.map((s) => ({ ...s, title: s.title ?? `${def.id}.${s.id}.title`, text: s.text ?? `${def.id}.${s.id}.text` })),
  };
}

/* ------------------------------------------------------------------ routes */

const splitRoute = (r: string): { segs: string[]; query: Record<string, string> } => {
  const [path = '/', q = ''] = r.split('?');
  const query: Record<string, string> = {};
  for (const part of q.split('&').filter(Boolean)) {
    const [k = '', v = ''] = part.split('=');
    query[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return { segs: path.split('#')[0]!.split('/').filter(Boolean), query };
};

/**
 * How well a definition's route matches an address: null = no match, else a specificity score (more literal
 * segments, a model, a query = higher). `model` is read from the `:model` segment.
 */
export function tourRouteScore(def: Pick<TourDef, 'route' | 'model'>, url: string): number | null {
  const want = splitRoute(def.route);
  const got = splitRoute(url);
  if (want.segs.length !== got.segs.length) return null;
  let score = 0;
  for (let i = 0; i < want.segs.length; i++) {
    const w = want.segs[i]!;
    const g = got.segs[i]!;
    if (w.startsWith(':')) {
      // a record id: digits, or `new` (the engine's new record) — never a literal page such as `/m/student/import`
      if (w === ':id' && !/^(?:\d+|new)$/.test(g)) return null;
      if (w === ':model' && def.model && g !== def.model) return null;
      if (w === ':model' && def.model) score += 10;
      continue;
    }
    if (w !== g) return null;
    score += 10;
  }
  for (const [k, v] of Object.entries(want.query)) {
    if (got.query[k] !== v) return null;
    score += 5;
  }
  return score;
}

/** The best definition for an address on a surface (null = none). */
export function tourForUrl<T extends Pick<TourDef, 'route' | 'model' | 'surface' | 'kind'>>(defs: readonly T[], surface: TourSurface, url: string): T | null {
  let best: T | null = null;
  let bestScore = -1;
  for (const d of defs) {
    if (d.surface !== surface || d.kind !== 'screen') continue;
    const s = tourRouteScore(d, url);
    if (s !== null && s > bestScore) [best, bestScore] = [d, s];
  }
  return best;
}

/** `:model` of an engine address ('/m/student/12' → 'student'), else null. */
export function tourModelOf(url: string): string | null {
  const segs = splitRoute(url).segs;
  return segs[0] === 'm' && segs[1] ? segs[1] : null;
}

/**
 * A task step's `route:` pattern against an address: like a route, but `:id` = a number and `*` = any one segment.
 * `/m/group/:id` matches `/m/group/12`, never `/m/group/new`.
 */
export function tourPathMatches(pattern: string, url: string): boolean {
  const want = splitRoute(pattern);
  const got = splitRoute(url);
  if (want.segs.length !== got.segs.length) return false;
  return want.segs.every((w, i) => {
    const g = got.segs[i]!;
    if (w === '*') return true;
    if (w === ':id') return /^\d+$/.test(g);
    if (w.startsWith(':')) return true;
    return w === g;
  }) && Object.entries(want.query).every(([k, v]) => got.query[k] === v);
}

/* ------------------------------------------------------------------ filtering */

/** What a step or a tour needs to know about the viewer (the wrapper builds it once per start). */
export interface TourViewer {
  /** the permission check (staff: navCan(user); portal: always false) */
  can: (perm: string) => boolean;
  isOwner: boolean;
  /** the center features that are on */
  features: ReadonlySet<TourFeature>;
  /** < 600 px wide */
  phone: boolean;
}

const allowed = (x: { perms?: readonly string[]; features?: readonly TourFeature[]; ownerOnly?: boolean }, v: TourViewer) =>
  (!x.perms?.length || x.perms.some((p) => v.can(p))) && (!x.features?.length || x.features.every((f) => v.features.has(f))) && (!x.ownerOnly || v.isOwner);

/** The tour is for this viewer at all. */
export const tourAllowed = (def: Pick<TourDef, 'perms' | 'features' | 'ownerOnly'>, v: TourViewer): boolean => allowed(def, v);

/** The steps this viewer gets (permissions, features, owner, phone), in order. */
export function tourStepsFor(steps: readonly TourStep[], v: TourViewer): TourStep[] {
  return steps.filter((s) => allowed(s, v) && (s.phone === 'skip' ? !v.phone : s.phone === 'only' ? v.phone : true));
}

/* ------------------------------------------------------------------ state (UserSettings.tours, portal_identities.tours) */

export const TOUR_LIMITS = {
  /** the most tour ids kept in `seen` (each is a TOUR_IDS id: the list is far shorter) */
  seenMax: 300,
  idMax: 64,
  versionMax: 999,
  /** how long a step waits for its anchor before it is skipped */
  anchorWaitMs: 1500,
  /** how long an auto start waits for the page to be ready */
  readyWaitMs: 8000,
  titleMax: 40,
  textMax: 160,
  /** accounts older than this when the tours shipped get the one-time invitation instead of automatic tours */
  inviteAfterDays: 30,
} as const;

export interface TourSeen {
  /** the definition's version when it was closed */
  v: number;
  /** finished («إنهاء») or skipped («تخطي الجولة», Esc) */
  s: 'done' | 'skipped';
}

/**
 * The per-person state. `auto` = screen tours start by themselves («تشغيل الجولات تلقائيًا»); `invite` = an account
 * that predates the tours (tenant migration «user_tours»): 'pending' shows the one-time «جديد: الجولة الإرشادية»
 * invitation instead of the welcome tour, 'done' once answered.
 */
export interface TourState {
  auto: boolean;
  invite?: 'pending' | 'done';
  seen: Partial<Record<TourId, TourSeen>>;
}

export const DEFAULT_TOUR_STATE: TourState = { auto: true, seen: {} };

/** A PATCH: `auto` / `invite` replace; `seen` merges per id (null forgets it). */
export interface TourStatePatch {
  auto?: boolean;
  invite?: 'pending' | 'done';
  seen?: Record<string, TourSeen | null>;
}

const seenOk = (v: unknown): v is TourSeen => {
  const s = v as TourSeen | null;
  return !!s && typeof s === 'object' && Number.isInteger(s.v) && s.v >= 1 && s.v <= TOUR_LIMITS.versionMax && (s.s === 'done' || s.s === 'skipped');
};

/**
 * Stored (or sent) state → a complete, bounded TourState: unknown ids and malformed entries dropped, at most
 * TOUR_LIMITS.seenMax ids (the last ones kept), `auto` true unless false.
 */
export function normalizeTourState(stored: unknown): TourState {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof TourState, unknown>>;
  const seen: Partial<Record<TourId, TourSeen>> = {};
  const entries = Object.entries(raw.seen && typeof raw.seen === 'object' ? (raw.seen as Record<string, unknown>) : {})
    .filter(([id, v]) => isTourId(id) && seenOk(v));
  for (const [id, v] of entries.slice(-TOUR_LIMITS.seenMax)) seen[id as TourId] = { v: (v as TourSeen).v, s: (v as TourSeen).s };
  const out: TourState = { auto: raw.auto !== false, seen };
  if (raw.invite === 'pending' || raw.invite === 'done') out.invite = raw.invite;
  return out;
}

/** Apply a PATCH (API before saving, the clients for their optimistic copy); the result is normalized. */
export function mergeTourState(current: TourState, patch: TourStatePatch): TourState {
  const seen: Record<string, TourSeen> = { ...current.seen };
  for (const [id, v] of Object.entries(patch.seen ?? {})) {
    delete seen[id]; // re-inserted last: the oldest ids are the ones dropped past the limit
    if (v !== null) seen[id] = v;
  }
  return normalizeTourState({ auto: patch.auto ?? current.auto, invite: patch.invite ?? current.invite, seen });
}

/** The state says this tour (at this version) needs no automatic start. */
export function tourSeen(state: TourState, def: Pick<TourDef, 'id' | 'version' | 'reshow'>): boolean {
  const s = state.seen[def.id];
  return !!s && (s.v >= def.version || !def.reshow);
}

/**
 * The automatic start rules (§5) for one page view:
 *  1. the welcome tour comes first — or, for an account that predates the tours, the one-time invitation;
 *  2. a screen's tour runs once by itself while `auto` is on and it is not `seen` (a higher version only with `reshow`);
 *  3. at most one automatic tour per page view (the caller asks once per navigation);
 *  4. never while `busy` (a dialog is open, a collection is in progress at the POS) — the caller passes it.
 * Returns what to show: the invitation, the welcome tour, the page's tour, or nothing.
 */
export function autoTourDecision(
  state: TourState,
  welcome: Pick<TourDef, 'id' | 'version' | 'reshow'> | null,
  page: Pick<TourDef, 'id' | 'version' | 'reshow' | 'auto' | 'kind'> | null,
  busy = false,
): { show: 'invite' } | { show: 'welcome' } | { show: 'page' } | null {
  if (busy) return null;
  if (state.invite === 'pending') return { show: 'invite' };
  if (!state.auto) return null;
  if (welcome && !tourSeen(state, welcome)) return { show: 'welcome' };
  if (page && page.kind === 'screen' && page.auto !== false && !tourSeen(state, page)) return { show: 'page' };
  return null;
}

/**
 * The migration's rule (tenant «user_tours»): an account created more than TOUR_LIMITS.inviteAfterDays days before the
 * release gets `{auto: false, invite: 'pending'}`; a newer one the default (automatic tours). `now` = the migration.
 */
export function tourStateForAccountAge(createdAt: Date, now: Date): TourState {
  const old = now.getTime() - createdAt.getTime() > TOUR_LIMITS.inviteAfterDays * 86_400_000;
  return old ? { auto: false, invite: 'pending', seen: {} } : { ...DEFAULT_TOUR_STATE, seen: {} };
}
