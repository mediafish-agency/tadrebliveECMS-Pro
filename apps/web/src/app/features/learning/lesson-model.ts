/**
 * OWNER: L-W2. The lesson editor's pure rules (lesson-model.spec.ts): the YouTube link → id, the form ⇄ LrnLessonPatch,
 * the count of unsaved changes («تعديلات غير محفوظة: {{n}}»), the release choice of P1 (now / from a date; drip and
 * session are P2).
 */
import { LRN_YOUTUBE_ID_RE, type L, type LrnDoc, type LrnLessonDto, type LrnLessonKind, type LrnLessonPatch, type LrnRelease } from '@ecms/shared';

/** The YouTube video id of a link (watch, youtu.be, shorts, embed, live, m.) or a bare id; null when none. */
export function youtubeId(input: string): string | null {
  const s = input.trim();
  if (LRN_YOUTUBE_ID_RE.test(s)) return s;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(?:www\.|m\.|music\.)/, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1] ?? null;
  }
  return id && LRN_YOUTUBE_ID_RE.test(id) ? id : null;
}

/** The public watch page of an id (the staff preview opens it in a new tab: no YouTube frame in the staff app). */
export const youtubeWatchUrl = (id: string): string => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;

/** What the lesson editor edits. */
export interface LessonForm {
  title: L;
  body: LrnDoc | null;
  youtubeId: string | null;
  mediaId: number | null;
  quizId: number | null;
  durationMin: number | null;
  freePreview: boolean;
  allowDownload: boolean;
  release: LrnRelease;
  /** Phase 9b (video-core): «عدد مرات المشاهدة» of a video lesson (1–50; null = no limit) */
  maxViews: number | null;
}

export function lessonForm(l: LrnLessonDto): LessonForm {
  return {
    title: { ...l.title },
    body: l.body,
    youtubeId: l.youtubeId,
    mediaId: l.mediaId,
    quizId: l.quizId,
    durationMin: l.durationSec === null ? null : Math.round(l.durationSec / 60),
    freePreview: l.freePreview,
    allowDownload: l.allowDownload,
    release: l.release.type === 'date' ? { type: 'date', at: l.release.at } : l.release.type === 'now' ? { type: 'now' } : l.release,
    maxViews: l.maxViews ?? null,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const FIELDS = ['title', 'body', 'youtubeId', 'mediaId', 'quizId', 'durationMin', 'freePreview', 'allowDownload', 'release', 'maxViews'] as const;

/** The fields that differ from the loaded lesson. */
export function changedFields(saved: LessonForm, now: LessonForm): (typeof FIELDS)[number][] {
  return FIELDS.filter((k) => !same(saved[k], now[k]));
}

/** The PATCH of the changed fields (with the loaded rowVersion). */
export function lessonPatch(saved: LessonForm, now: LessonForm, rowVersion: number): LrnLessonPatch {
  const p: LrnLessonPatch = { rowVersion };
  for (const k of changedFields(saved, now)) {
    if (k === 'durationMin') p.durationSec = now.durationMin === null ? null : Math.round(now.durationMin * 60);
    else (p as unknown as Record<string, unknown>)[k] = now[k];
  }
  return p;
}

/** Which kinds may be a free preview (§2.1: youtube and text only) and which carry notes (all but text). */
export const canPreviewFree = (kind: LrnLessonKind): boolean => kind === 'youtube' || kind === 'text';
export const hasNotes = (kind: LrnLessonKind): boolean => kind !== 'text';

/** The release options of P1 (drip / session arrive with P2). */
export const RELEASE_TYPES_P1 = ['now', 'date'] as const;

/** A lesson title is complete with its Arabic (the app's first language) — English is optional. */
export const titleMissing = (t: L): boolean => !t.ar.trim();
