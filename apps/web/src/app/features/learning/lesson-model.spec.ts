import { describe, expect, it } from 'vitest';
import { parseLrnEmbed, youtubeLrnEmbed, type LrnLessonDto } from '@ecms/shared';
import { changedFields, canPreviewFree, embedParse, embedText, hasEmbed, hasNotes, lessonForm, lessonPatch, titleMissing, youtubeId, youtubeWatchUrl } from './lesson-model';

const LESSON: LrnLessonDto = {
  id: 5, unitId: 2, kind: 'youtube', title: { ar: 'درس', en: '' }, status: 'draft', durationSec: 600, freePreview: false, lessonNo: null, sort: 1,
  mediaStatus: null, docMedia: {}, courseId: 1, body: null, mediaId: null, media: null, youtubeId: 'dQw4w9WgXcQ', quizId: null, protection: 'standard',
  allowDownload: false, maxViews: null, release: { type: 'now' }, rowVersion: 3, updatedAt: '2026-10-21T10:00:00Z',
} as LrnLessonDto;

describe('the lesson editor\'s rules', () => {
  it('YouTube: every link shape gives the id; anything else null', () => {
    for (const link of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s', 'youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ?si=x',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ', ' dQw4w9WgXcQ ',
    ]) expect(youtubeId(link), link).toBe('dQw4w9WgXcQ');
    for (const bad of ['', 'https://vimeo.com/123', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short', 'javascript:alert(1)', 'https://youtu.be/']) {
      expect(youtubeId(bad), bad).toBeNull();
    }
    expect(youtubeWatchUrl('dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('the form counts only what changed, and the patch carries just that (minutes → seconds)', () => {
    const saved = lessonForm(LESSON);
    expect(saved.durationMin).toBe(10);
    const now = { ...saved, title: { ar: 'درس معدل', en: '' }, durationMin: 12, freePreview: true };
    expect(changedFields(saved, now)).toEqual(['title', 'durationMin', 'freePreview']);
    expect(lessonPatch(saved, now, 3)).toEqual({ rowVersion: 3, title: { ar: 'درس معدل', en: '' }, durationSec: 720, freePreview: true });
    expect(changedFields(saved, lessonForm(LESSON))).toEqual([]);
    expect(lessonPatch(saved, { ...saved, durationMin: null }, 3)).toEqual({ rowVersion: 3, durationSec: null });
  });

  it('kinds: free preview only YouTube / text; notes on every kind but text; a title needs its Arabic', () => {
    expect(['video', 'youtube', 'text', 'pdf', 'quiz'].filter((k) => canPreviewFree(k as never))).toEqual(['youtube', 'text']);
    expect(hasNotes('text')).toBe(false);
    expect(hasNotes('pdf')).toBe(true);
    expect(titleMissing({ ar: ' ', en: 'Lesson' })).toBe(true);
    expect(titleMissing({ ar: 'درس', en: '' })).toBe(false);
  });

  it('Phase 9b: the pasted frame — its first text, whether a paste fits the kind, the PATCH it makes', () => {
    const vimeo = parseLrnEmbed('https://vimeo.com/123456789');
    if (!vimeo.ok) throw new Error('vimeo');
    const embedLesson = { ...LESSON, kind: 'embed', youtubeId: null, embed: vimeo.embed } as LrnLessonDto;
    expect(hasEmbed('embed') && hasEmbed('youtube') && !hasEmbed('pdf')).toBe(true);
    expect(embedText(LESSON)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(embedText({ ...LESSON, embed: youtubeLrnEmbed('dQw4w9WgXcQ', 90) })).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s');
    expect(embedText(embedLesson)).toBe('https://player.vimeo.com/video/123456789?dnt=1');
    // a YouTube video fits a YouTube lesson only; any other platform an `embed` one; this page's host never
    expect(embedParse('https://youtu.be/dQw4w9WgXcQ', 'youtube', 'demo.example').fits).toBe(true);
    expect(embedParse('https://youtu.be/dQw4w9WgXcQ', 'embed', 'demo.example').fits).toBe(false);
    expect(embedParse('<iframe src="https://player.vimeo.com/video/123456789" width="640" height="480"></iframe>', 'embed', 'demo.example').fits).toBe(true);
    expect(embedParse('https://vimeo.com/123456789', 'youtube', 'demo.example').fits).toBe(false);
    expect(embedParse('https://demo.example/x', 'embed', 'demo.example').parse).toEqual({ ok: false, error: 'blocked_host' });
    // the PATCH: the text as LrnEmbedInput (+ the shape); emptied: the frame cleared (a YouTube lesson: its id)
    const saved = lessonForm(embedLesson);
    expect(saved.embed).toEqual({ kind: 'embed', text: 'https://player.vimeo.com/video/123456789?dnt=1', aspect: '16:9' });
    expect(lessonPatch(saved, { ...saved, embed: { ...saved.embed!, text: 'https://vimeo.com/987654321', aspect: '4:3' } }, 3))
      .toEqual({ rowVersion: 3, embed: { input: 'https://vimeo.com/987654321', aspect: '4:3' } });
    expect(lessonPatch(saved, { ...saved, embed: { ...saved.embed!, text: ' ' } }, 3)).toEqual({ rowVersion: 3, embed: null });
    const yt = lessonForm(LESSON);
    expect(lessonPatch(yt, { ...yt, embed: { ...yt.embed!, text: '' } }, 3)).toEqual({ rowVersion: 3, youtubeId: null });
    expect(canPreviewFree('embed')).toBe(true);
    expect(lessonForm({ ...LESSON, kind: 'pdf' } as LrnLessonDto).embed).toBeNull();
  });
});
