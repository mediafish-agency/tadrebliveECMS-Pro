import { describe, expect, it } from 'vitest';
import type { LrnLessonDto } from '@ecms/shared';
import { changedFields, canPreviewFree, hasNotes, lessonForm, lessonPatch, titleMissing, youtubeId, youtubeWatchUrl } from './lesson-model';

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
});
