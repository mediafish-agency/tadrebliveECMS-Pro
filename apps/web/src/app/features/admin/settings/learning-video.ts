import { learningAvailableFor, learningVideoFor, type LearningPlatformSetting } from '@ecms/shared';
import { sameIds } from './learning-availability';

/**
 * p9c — the console's «الفيديو المحمي» and «معالجة الفيديو» (Settings → «التعلّم», platform_settings.learning `video` and
 * `worker`; LearningPlatformSettingsSchema), pure (learning-video.spec.ts).
 *
 * Protected video: none («إيقاف»), «جميع مراكز التعلّم» or «مراكز محددة». A center gets it only while it also has
 * «التعلّم» (learningVideoFor). «إيقاف» saves an empty list; «جميع مراكز التعلّم» keeps the chosen centers (as the
 * learning list is kept under «جميع المراكز»), so going back to «مراكز محددة» shows them again.
 */
export const VIDEO_MODES = ['off', 'all', 'some'] as const;
export type VideoMode = (typeof VIDEO_MODES)[number];
type VideoListing = LearningPlatformSetting['video'];
type WorkerSetting = LearningPlatformSetting['worker'];
type Availability = Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds'>;

export function videoModeOf(v: VideoListing): VideoMode {
  return v.allCenters ? 'all' : v.tenantIds.length ? 'some' : 'off';
}

export function videoListing(mode: VideoMode, tenantIds: readonly number[]): VideoListing {
  return mode === 'off' ? { allCenters: false, tenantIds: [] } : { allCenters: mode === 'all', tenantIds: [...tenantIds] };
}

/** The same listing (the section's «unsaved» check). */
export const sameVideo = (a: VideoListing, b: VideoListing): boolean => a.allCenters === b.allCenters && sameIds(a.tenantIds, b.tenantIds);

/** The chosen centers that cannot get protected video because «التعلّم» is not available to them (the hint). */
export const videoWithoutLearning = (learning: Availability, tenantIds: readonly number[]): number[] =>
  tenantIds.filter((id) => !learningAvailableFor(learning, id));

/**
 * Does a change stop protected video in centers that had it? Then their uploads and playback stop at once and the live
 * sessions end within a minute (play.service.ts recheckAccess) — asked first. Only the centers that KEEP «التعلّم»
 * count: one that loses «التعلّم» is asked about by learningLosses. 'off' = nobody keeps it (the list emptied);
 * 'all' = «جميع مراكز التعلّم» left for a list that misses some of them; 'some' = listed centers taken off.
 */
export function videoLosses(
  prev: Availability & Pick<LearningPlatformSetting, 'video'>, next: Availability & Pick<LearningPlatformSetting, 'video'>,
): 'off' | 'all' | 'some' | 'none' {
  if (next.video.allCenters) return 'none';
  const loses = (id: number) => learningAvailableFor(next, id) && !next.video.tenantIds.includes(id);
  let lost: boolean;
  if (prev.video.allCenters) {
    // every center with «التعلّم» had it; with «التعلّم» for every center, a list always leaves some out
    lost = prev.allCenters ? next.allCenters || next.tenantIds.some(loses) : prev.tenantIds.some(loses);
  } else {
    lost = prev.video.tenantIds.some((id) => learningVideoFor(prev, id) && loses(id));
  }
  if (!lost) return 'none';
  if (!next.video.tenantIds.length) return 'off';
  return prev.video.allCenters ? 'all' : 'some';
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
