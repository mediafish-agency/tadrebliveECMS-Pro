/**
 * OWNER: L-W2. The lesson editor's pure rules (lesson-model.spec.ts): the YouTube link → id, the form ⇄ LrnLessonPatch,
 * the count of unsaved changes («تعديلات غير محفوظة: {{n}}»), the release choice of P1 (now / from a date; drip and
 * session are P2).
 */
import {
  LRN_PREVIEW_LESSON_KINDS, LRN_YOUTUBE_ID_RE, parseLrnEmbed, type L, type LrnDoc, type LrnEmbedAspect, type LrnEmbedParse, type LrnLessonDto, type LrnLessonKind,
  type LrnLessonPatch, type LrnRelease,
} from '@ecms/shared';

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
  /**
   * Phase 9b (player-embeds): a `youtube` / `embed` lesson's frame as staff typed it — the pasted link or embed code
   * (`text`, sent as LrnEmbedInput only when it changed: the API parses it and stores only the result) and the chosen
   * shape; null for the other kinds.
   */
  embed: EmbedField | null;
}

/** What the paste field holds. */
export interface EmbedField {
  kind: 'youtube' | 'embed';
  text: string;
  aspect: LrnEmbedAspect | null;
}

/** The kinds whose frame is pasted (YouTube stays its own kind: embed.ts). */
export const hasEmbed = (kind: LrnLessonKind): kind is 'youtube' | 'embed' => kind === 'youtube' || kind === 'embed';

/** The paste field's first text: the stored frame's address (a YouTube lesson: its watch page, with its start). */
export function embedText(l: Pick<LrnLessonDto, 'kind' | 'youtubeId' | 'embed'>): string {
  if (l.kind === 'youtube') {
    if (!l.youtubeId) return '';
    const start = l.embed?.provider === 'youtube' ? new URL(l.embed.src).searchParams.get('start') : null;
    return `${youtubeWatchUrl(l.youtubeId)}${start ? `&t=${start}s` : ''}`;
  }
  return l.kind === 'embed' ? l.embed?.src ?? '' : '';
}

/**
 * The editor's own parse of a paste (the same parser as the API; this page's host blocked as a hint — the server's
 * check decides) and whether it fits the lesson's kind: a YouTube video belongs to a YouTube lesson, every other
 * platform to an `embed` one.
 */
export function embedParse(text: string, kind: LrnLessonKind, host: string): { parse: LrnEmbedParse; fits: boolean } {
  const parse = parseLrnEmbed(text, { blockedHosts: host ? [host] : [] });
  const fits = parse.ok && (kind === 'youtube' ? !!parse.youtubeId : kind === 'embed' && !parse.youtubeId);
  return { parse, fits };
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
    embed: hasEmbed(l.kind) ? { kind: l.kind, text: embedText(l), aspect: l.kind === 'embed' ? l.embed?.aspect ?? null : null } : null,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const FIELDS = ['title', 'body', 'youtubeId', 'mediaId', 'quizId', 'durationMin', 'freePreview', 'allowDownload', 'release', 'maxViews', 'embed'] as const;

/** The fields that differ from the loaded lesson. */
export function changedFields(saved: LessonForm, now: LessonForm): (typeof FIELDS)[number][] {
  return FIELDS.filter((k) => !same(saved[k], now[k]));
}

/** The PATCH of the changed fields (with the loaded rowVersion). */
export function lessonPatch(saved: LessonForm, now: LessonForm, rowVersion: number): LrnLessonPatch {
  const p: LrnLessonPatch = { rowVersion };
  for (const k of changedFields(saved, now)) {
    if (k === 'durationMin') p.durationSec = now.durationMin === null ? null : Math.round(now.durationMin * 60);
    else if (k === 'embed') Object.assign(p, embedPatch(now.embed));
    else (p as unknown as Record<string, unknown>)[k] = now[k];
  }
  return p;
}

/** The paste's part of a PATCH: the text as LrnEmbedInput (+ the shape); an emptied field clears the frame (a YouTube
 * lesson's video through P1's id field: the API's `embed: null` clears only a YouTube lesson's start / title). */
function embedPatch(e: EmbedField | null): Pick<LrnLessonPatch, 'embed' | 'youtubeId'> {
  const text = e?.text.trim() ?? '';
  if (!text) return e?.kind === 'youtube' ? { youtubeId: null } : { embed: null };
  return { embed: { input: text, ...(e?.aspect ? { aspect: e.aspect } : {}) } };
}

/** Which kinds may be a free preview (§2.1 + Phase 9b: YouTube, another platform, text) and which carry notes (all but text). */
export const canPreviewFree = (kind: LrnLessonKind): boolean => LRN_PREVIEW_LESSON_KINDS.includes(kind);
export const hasNotes = (kind: LrnLessonKind): boolean => kind !== 'text';

/** The release options of P1 (drip / session arrive with P2). */
export const RELEASE_TYPES_P1 = ['now', 'date'] as const;

/** A lesson title is complete with its Arabic (the app's first language) — English is optional. */
export const titleMissing = (t: L): boolean => !t.ar.trim();
