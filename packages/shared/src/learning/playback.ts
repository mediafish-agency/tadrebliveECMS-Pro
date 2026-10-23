/**
 * Protected video playback — P2 (docs/PHASE9-LMS-PLAN.md §4.5, §6.2–§6.5). Defined at step 0 so P2 does not reopen the
 * contract; INERT in P1: no P1 route, page or job reads it (the API's play routes and the player are L-V1 / L-W4's).
 * Every number of §6.2–§6.4 is here, so the API, the player and the specs agree.
 */
import type { L } from '../i18n.js';

export const LEARNING_PLAYBACK = {
  /** the player beats this often (and on seeking / seeked / pause / visibility) */
  heartbeatSec: 30,
  /** a session without a beat this long is `expired` */
  beatTimeoutSec: 75,
  /** the in-memory session map is mirrored to lrn_play_sessions this often (and at start / end) */
  mirrorSec: 60,
  /** after an API restart a session reloads from its mirror when the mirror is at most this old */
  reloadMirrorMaxAgeSec: 90,
  /** a session lives at most this long; the player then restarts it (a new watermark code) */
  sessionMaxSec: 6 * 3600,
  /** HLS: fMP4 segments of 6 s, 2-s GOP, a new AES-128 key every 10 segments (60 s), shared by all renditions */
  segmentSec: 6,
  gopSec: 2,
  keyGroupSegments: 10,
  keyGroupSec: 60,
  /** key access: g ∈ [group(pos) − behind, group(pos) + ahead] */
  keyWindowBehind: 1,
  keyWindowAhead: 2,
  /**
   * at most this many NEW groups per minute — per student (a staff preview: per member), video and Cairo day across
   * sessions since security review #6 (a restart no longer resets the pace)
   */
  newGroupsPerMinute: 6,
  /** at most groupsPerElapsedMinute × the minutes since the day's first session of the video + groupsBase distinct groups that day */
  groupsPerElapsedMinute: 2,
  groupsBase: 10,
  /** distinct groups per student per Cairo day, across sessions (15 h of video) */
  dailyGroupBudget: 900,
  /** ≥ this share of a video's groups first fetched (that day, across sessions) faster than ripSpeed × real time → `rip_suspect` */
  ripShare: 0.9,
  ripSpeed: 0.6,
  /** the player's key retry (hls.js keyLoadPolicy) after a 429 on a seek */
  keyRetries: 3,
  keyRetryDelayMs: 500,
  /** the opened-key LRU (never logged, never persisted in clear) */
  openedKeyTtlSec: 300,
  openedKeyMax: 20_000,
  /** more than this many takeovers a day records a `takeover` event */
  takeoversPerDayEvent: 5,
  /**
   * more than this many starts of ONE video by a student in a Cairo day — or a start the start limit refuses — records a
   * `takeover` event too (`detail.restarts`; at most one a student a day): the restart loop of security review #6
   */
  restartsPerDayEvent: 20,
  /** `lrn_settings.device_limit` (1–5) and `concurrent_streams` (1–2) defaults */
  deviceLimitDefault: 2,
  deviceLimitMax: 5,
  concurrentStreamsDefault: 1,
  concurrentStreamsMax: 2,
  /** a device unused this long stops counting */
  deviceIdleDays: 60,
  /** the bandwidth policy against learningBandwidthBytes (an owner item, §16 item 5) */
  bandwidth: { warnPct: 80, capPct: 100, refusePct: 125, capLevel: '480p' },
  /**
   * per-session / per-attempt throttles (the playback routes skip the per-IP bucket, F7); the play START is limited per
   * STUDENT (a staff preview per member), never per address: startsPerWindow in startsWindowSec, then 429
   * learn_play_starts (Phase 9b security review #3)
   */
  throttles: { beatsPerMin: 6, keysPerMin: 20, playlistsPerMin: 10, quizSavesPerMin: 60, startsPerWindow: 10, startsWindowSec: 600 },
  /** progress is coalesced in memory and flushed per center this often (and at shutdown) */
  progressFlushSec: 30,
  /** the playlist ticket: base64url(HMAC-SHA256(K_play, sid ‖ kind ‖ group)[0..16]) */
  ticketBytes: 16,
  /** HKDF info of K_play (from ECMS_SECRET_KEY) */
  ticketKeyInfo: 'ecms:lrn-play',
  /** the moving watermark (§6.5) */
  watermark: {
    moveMinSec: 8, moveMaxSec: 15, flashEveryMinSec: 120, flashEveryMaxSec: 240, flashSec: 1.5, flashOpacity: 0.5,
    opacityDefault: 0.18, opacityMin: 0.12, opacityMax: 0.35, codeLength: 6, tamperCheckMs: 2000,
  },
} as const;

export const LRN_RENDITIONS = ['1080p', '720p', '480p', '360p'] as const;
export type LrnRendition = (typeof LRN_RENDITIONS)[number];

/** The ladder (§5.3): when a rendition is made and its encoder settings. 1080p only with the center's option. */
export const LRN_LADDER: Readonly<Record<LrnRendition, { minSourceHeight: number; crf: number; level: string; maxrateK: number; bufsizeK: number; audioK: number }>> = {
  '1080p': { minSourceHeight: 1000, crf: 23, level: '4.1', maxrateK: 3500, bufsizeK: 7000, audioK: 128 },
  '720p': { minSourceHeight: 700, crf: 23, level: '3.1', maxrateK: 1800, bufsizeK: 3600, audioK: 96 },
  '480p': { minSourceHeight: 470, crf: 24, level: '3.1', maxrateK: 900, bufsizeK: 1800, audioK: 64 },
  '360p': { minSourceHeight: 0, crf: 26, level: '3.0', maxrateK: 500, bufsizeK: 1000, audioK: 64 },
};

/** `lrn_play_sessions.client` */
export const LRN_PLAY_CLIENTS = ['mse', 'native', 'app_android', 'app_ios', 'app_desktop', 'staff'] as const;
export type LrnPlayClient = (typeof LRN_PLAY_CLIENTS)[number];
/** `lrn_play_sessions.end_reason` */
export const LRN_PLAY_END_REASONS = ['ended', 'taken_over', 'revoked', 'expired', 'tamper', 'velocity', 'device', 'limit'] as const;
export type LrnPlayEndReason = (typeof LRN_PLAY_END_REASONS)[number];
/** `lrn_security_events.kind` */
export const LRN_SECURITY_EVENT_KINDS = [
  'takeover', 'velocity', 'tamper', 'device_limit', 'devtools', 'capture_detected', 'screenshot', 'key_budget', 'rip_suspect',
] as const;
export type LrnSecurityEventKind = (typeof LRN_SECURITY_EVENT_KINDS)[number];
export const LRN_SECURITY_EVENT_LABELS: Readonly<Record<LrnSecurityEventKind, L>> = {
  takeover: { ar: 'إعادة تشغيل متكررة أو من أجهزة مختلفة', en: 'Repeated restarts or playback from different devices' },
  velocity: { ar: 'سرعة غير طبيعية في طلب مفاتيح الفيديو', en: 'Unusual speed fetching video keys' },
  tamper: { ar: 'محاولة إخفاء العلامة المائية', en: 'Attempt to hide the watermark' },
  device_limit: { ar: 'محاولة التشغيل على جهاز إضافي', en: 'Attempt to play on an extra device' },
  devtools: { ar: 'فتح أدوات المطور أثناء التشغيل', en: 'Developer tools opened during playback' },
  capture_detected: { ar: 'اكتشاف تسجيل الشاشة', en: 'Screen recording detected' },
  screenshot: { ar: 'لقطة شاشة', en: 'Screenshot' },
  key_budget: { ar: 'تجاوز حد المشاهدة اليومي', en: 'Daily viewing limit exceeded' },
  rip_suspect: { ar: 'اشتباه في تنزيل الفيديو', en: 'Suspected video download' },
};

/** `lrn_lessons.protection`: `app_only` is P3 (Phase 8's app sessions only, D23). */
export const LRN_PROTECTIONS = ['standard', 'app_only'] as const;
export type LrnProtection = (typeof LRN_PROTECTIONS)[number];

/* ------------------------------------------------------------------ DTOs (LEARN_PATHS.play*, P2) */

/** POST LEARN_PATHS.student(id).play(lessonId) body: the web sends mse | native; the app sends app_* (Phase 8 headers). */
export interface PlayStartRequest {
  client: 'mse' | 'native' | 'app_android' | 'app_ios' | 'app_desktop';
}

/** The start answer (§4.5). `masterUrl` carries the session's ticket (`?t=`); segments come from the learning CDN. */
export interface PlayStart {
  sessionId: string;
  masterUrl: string;
  heartbeatSec: number;
  /** seconds: the resume point */
  resumeAt: number;
  /** ISO: the session's 6-hour end */
  expiresAt: string;
  watermark: { lines: string[]; code: string; seed: number; opacity: number };
  /** the bandwidth policy may cap the ladder */
  levelsCap?: '480p';
  /**
   * Phase 9b, L-DRM seam (seams.ts): present ONLY when the API's LEARN_DRM_SYSTEMS lists a system the device supports
   * and the media has a DRM rendition set — never in P2 / P3 as shipped (the variable is empty: every answer's bytes
   * are the AES-128 ones). The player then swaps hls.js for Shaka Player behind the same component.
   */
  drm?: LrnPlayDrm;
}

/** The DRM part of PlayStart (inert: seams.ts). */
export interface LrnPlayDrm {
  system: 'widevine' | 'playready' | 'fairplay';
  /** the session's manifest (DASH for Widevine / PlayReady, HLS for FairPlay), ticketed like masterUrl */
  manifestUrl: string;
  /** the license route of this session: /api/portal/learn/play/<sid>/license/<system> (the same session checks as a key) */
  licenseUrl: string;
  /** FairPlay: the certificate's URL */
  certificateUrl?: string;
}

/** POST LEARN_PATHS.beat(sid) */
export interface PlayBeat {
  /** seconds */
  pos: number;
  playing: boolean;
  /** the rendition playing */
  level: LrnRendition | null;
  /** bytes loaded since the last beat (the egress estimate) */
  bytes: number;
  buffered: number;
  visible: boolean;
  fullscreen: boolean;
  /** tamper / devtools / capture counters since the last beat */
  events: Partial<Record<'tamper' | 'devtools' | 'capture_detected' | 'screenshot', number>>;
}
export type PlayStopReason = 'taken_over' | 'revoked' | 'expired' | 'limit' | 'tamper';
export type PlayBeatAnswer = { ok: true } | { stop: PlayStopReason };
