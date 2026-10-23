/**
 * The center limits' keys and their labels (limits.ts holds the rules and the write schema). A module of its own, without
 * zod: registry/platform.ts names the limits an add-on may raise from here, and the registry is in the web app's initial
 * bundle — importing limits.ts there would put its zod schema (and zod) in it (Phase 10 integration: +425 kB raw).
 */
import type { L } from './i18n.js';

export const LIMIT_KEYS = [
  'siteMediaBytes', 'siteMediaCount',
  'learningStorageBytes', 'learningBandwidthBytes', 'learningMaxSourceBytes', 'learningMaxVideoMinutes', 'learningTranscodeMinutes',
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

export const LIMIT_LABELS: Readonly<Record<LimitKey, L>> = {
  siteMediaBytes: { ar: 'مساحة صور الموقع', en: 'Website media storage' },
  siteMediaCount: { ar: 'عدد صور الموقع', en: 'Website media items' },
  learningStorageBytes: { ar: 'مساحة تخزين التعلّم', en: 'Learning storage' },
  learningBandwidthBytes: { ar: 'حجم المشاهدة الشهري', en: 'Monthly viewing bandwidth' },
  learningMaxSourceBytes: { ar: 'أقصى حجم لملف الفيديو', en: 'Maximum video file size' },
  learningMaxVideoMinutes: { ar: 'أقصى مدة للفيديو بالدقائق', en: 'Maximum video length (minutes)' },
  learningTranscodeMinutes: { ar: 'دقائق معالجة الفيديو شهريًا', en: 'Monthly video processing minutes' },
};
