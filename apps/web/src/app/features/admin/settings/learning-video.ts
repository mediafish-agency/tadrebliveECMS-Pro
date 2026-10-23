import { learningAvailableFor, learningVideoFor, type LearningEntitlementFlags, type LearningPlatformSetting } from '@ecms/shared';
import { ENTITLEMENT_CASES, casesOf, sameIds, type EntitlementsOf } from './learning-availability';

/**
 * p9c — the console's «الفيديو المحمي» and «معالجة الفيديو» (Settings → «التعلّم», platform_settings.learning `video` and
 * `worker`; LearningPlatformSettingsSchema), pure (learning-video.spec.ts).
 *
 * Protected video: none («إيقاف»), «جميع مراكز التعلّم» or «مراكز محددة». A center gets it only while it also has
 * «التعلّم» (learningVideoFor). «إيقاف» saves an empty list; «جميع مراكز التعلّم» keeps the chosen centers (as the
 * learning list is kept under «جميع المراكز»), so going back to «مراكز محددة» shows them again.
 *
 * Phase 10: with «حسب الباقة» on (`byPlan`), «جميع مراكز التعلّم» means every center that has «التعلّم» AND whose
 * plan includes protected video (the Learning plan, a trial, founding, a Basic center within «يستمر التعلّم حتى»); the
 * chosen centers stay the exceptions (video whatever their plan, while they have «التعلّم»). A center's entitlements
 * come from `ent(id)` when the section knows them (unknown: the worst case is asked, never marked).
 */
export const VIDEO_MODES = ['off', 'all', 'some'] as const;
export type VideoMode = (typeof VIDEO_MODES)[number];
type VideoListing = LearningPlatformSetting['video'];
type WorkerSetting = LearningPlatformSetting['worker'];
type Availability = Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'byPlan'>;

export function videoModeOf(v: VideoListing): VideoMode {
  return v.allCenters ? 'all' : v.tenantIds.length ? 'some' : 'off';
}

export function videoListing(mode: VideoMode, tenantIds: readonly number[]): VideoListing {
  return mode === 'off' ? { allCenters: false, tenantIds: [] } : { allCenters: mode === 'all', tenantIds: [...tenantIds] };
}

/** The same listing (the section's «unsaved» check). */
export const sameVideo = (a: VideoListing, b: VideoListing): boolean => a.allCenters === b.allCenters && sameIds(a.tenantIds, b.tenantIds);

/**
 * The chosen centers that cannot get protected video because «التعلّم» is not available to them (the hint). With
 * «حسب الباقة» a center that only its plan could give «التعلّم» is marked only when its entitlements are known to lack it.
 */
export const videoWithoutLearning = (learning: Availability, tenantIds: readonly number[], ent?: EntitlementsOf): number[] =>
  tenantIds.filter((id) => {
    const e = ent?.(id);
    if (learning.byPlan && learning.allCenters && !learning.tenantIds.includes(id) && !e) return false;
    return !learningAvailableFor(learning, id, e);
  });

type VideoSetting = Availability & Pick<LearningPlatformSetting, 'video'>;

/**
 * Does a change stop protected video in centers that had it? Then their uploads and playback stop at once and the live
 * sessions end within a minute (play.service.ts recheckAccess) — asked first. Only the centers that KEEP «التعلّم»
 * count: one that loses «التعلّم» is asked about by learningLosses. 'off' = nobody keeps it (the list emptied);
 * 'all' = «جميع مراكز التعلّم» left for a list that misses some of them; 'some' = listed centers taken off; Phase 10
 * 'byPlan' = «حسب الباقة» turned on and only the centers whose plan lacks protected video lose it. Every center is weighed
 * in every case its plan could be (ENTITLEMENT_CASES) unless `ent` knows it; without `byPlan` on either side the
 * answers are Phase 9's, unchanged.
 */
export function videoLosses(prev: VideoSetting, next: VideoSetting, ent?: EntitlementsOf): 'off' | 'all' | 'some' | 'byPlan' | 'none' {
  const lostFor = (id: number, e: LearningEntitlementFlags) => learningVideoFor(prev, id, e) && learningAvailableFor(next, id, e) && !learningVideoFor(next, id, e);
  // a center on no list (the id 0 is never a center): «جميع المراكز» / «جميع مراكز التعلّم» decide
  const bare = (s: VideoSetting): VideoSetting => ({ ...s, tenantIds: [], video: { ...s.video, tenantIds: [] } });
  const unlisted = (e: LearningEntitlementFlags) => learningVideoFor(bare(prev), 0, e) && learningAvailableFor(bare(next), 0, e) && !learningVideoFor(bare(next), 0, e);
  // a listed center: on the learning list or the video list of either side
  const listed = [...new Set([...prev.tenantIds, ...next.tenantIds, ...prev.video.tenantIds, ...next.video.tenantIds])];
  const listedLost = (cases: readonly LearningEntitlementFlags[] | null) =>
    listed.some((id) => (cases ?? casesOf(ent?.(id))).some((e) => lostFor(id, e)));
  const full = { learning: true, video: true };
  if (!unlisted(full) && !ENTITLEMENT_CASES.some(unlisted) && !listedLost(null)) return 'none';
  if (!next.video.allCenters && !next.video.tenantIds.length) return 'off';
  // «حسب الباقة» just turned on and the loss comes only from the plans (a center whose plan includes video loses nothing)
  if (next.byPlan && !prev.byPlan && !unlisted(full) && !listedLost([full])) return 'byPlan';
  // «جميع مراكز التعلّم» left for a list; else listed centers taken off (by plan: exceptions removed under «جميع»)
  return prev.video.allCenters && !next.video.allCenters ? 'all' : 'some';
}

/**
 * «معالجة الفيديو» (the converter's controls): the form shows the day duty as a whole percentage (0–100) and the
 * off-peak window as two 24-hour times (Africa/Cairo); empty fields are null.
 */
export interface WorkerForm {
  paused: boolean;
  from: string | null;
  to: string | null;
  dutyPct: number | null;
  maxQueued: number | null;
}

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const intIn = (v: number | null, min: number, max: number): v is number => v !== null && Number.isInteger(v) && v >= min && v <= max;

export function workerToForm(w: WorkerSetting): WorkerForm {
  return { paused: w.paused, from: w.offPeak.from, to: w.offPeak.to, dutyPct: Math.round(w.dayDuty * 100), maxQueued: w.maxQueuedPerCenter };
}

/**
 * The form as the setting, or null when a field cannot be saved (an empty or invalid time, a percentage outside
 * 0–100, a queue outside 1–100). A day duty whose percentage was not changed stays as stored (0.333 is not rounded),
 * and fields this form does not know are kept.
 */
export function workerFromForm(f: WorkerForm, prev: WorkerSetting): WorkerSetting | null {
  const { from, to, dutyPct, maxQueued } = f;
  if (!from || !to || !HHMM.test(from) || !HHMM.test(to) || !intIn(dutyPct, 0, 100) || !intIn(maxQueued, 1, 100)) return null;
  return {
    ...prev,
    paused: f.paused,
    offPeak: { ...prev.offPeak, from, to },
    dayDuty: dutyPct === Math.round(prev.dayDuty * 100) ? prev.dayDuty : dutyPct / 100,
    maxQueuedPerCenter: maxQueued,
  };
}

/** The same values (the section's «unsaved» check). */
export const sameWorkerForm = (a: WorkerForm, b: WorkerForm): boolean =>
  a.paused === b.paused && a.from === b.from && a.to === b.to && a.dutyPct === b.dutyPct && a.maxQueued === b.maxQueued;
