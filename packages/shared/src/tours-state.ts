/**
 * «الجولة الإرشادية» — the per-person tour state (UserSettings.tours, portal_identities.tours) and its bounds. Its own
 * module, apart from tours.ts (definitions, ids, routes, rules): the initial bundle carries this one (normalizeUserSettings
 * / mergeUserSettings), the tour chunk the rest. The known-id filter is a parameter (`known`, the API passes isTourId):
 * the shape and the cap are checked everywhere, unknown ids are dropped where the state is written.
 */

/** A tour id's shape (tours.ts TOUR_IDS holds the real ones). */
const ID_SHAPE = /^[a-z][a-z0-9-]{0,63}$/;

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
  /** by tour id (tours.ts TourId) */
  seen: Record<string, TourSeen>;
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
 * Stored (or sent) state → a complete, bounded TourState: malformed entries dropped (and, with `known`, ids that are
 * not tours), at most TOUR_LIMITS.seenMax ids (the last ones kept), `auto` true unless false.
 */
export function normalizeTourState(stored: unknown, known?: (id: string) => boolean): TourState {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof TourState, unknown>>;
  const seen: Record<string, TourSeen> = {};
  const entries = Object.entries(raw.seen && typeof raw.seen === 'object' ? (raw.seen as Record<string, unknown>) : {})
    .filter(([id, v]) => ID_SHAPE.test(id) && (!known || known(id)) && seenOk(v));
  for (const [id, v] of entries.slice(-TOUR_LIMITS.seenMax)) seen[id] = { v: (v as TourSeen).v, s: (v as TourSeen).s };
  const out: TourState = { auto: raw.auto !== false, seen };
  if (raw.invite === 'pending' || raw.invite === 'done') out.invite = raw.invite;
  return out;
}

/**
 * Apply a PATCH (API before saving, with `known` = isTourId; the clients for their optimistic copy); the result is
 * normalized.
 */
export function mergeTourState(current: TourState, patch: TourStatePatch, known?: (id: string) => boolean): TourState {
  const seen: Record<string, TourSeen> = { ...current.seen };
  for (const [id, v] of Object.entries(patch.seen ?? {})) {
    delete seen[id]; // re-inserted last: the oldest ids are the ones dropped past the limit
    if (v !== null) seen[id] = v;
  }
  return normalizeTourState({ auto: patch.auto ?? current.auto, invite: patch.invite ?? current.invite, seen }, known);
}
