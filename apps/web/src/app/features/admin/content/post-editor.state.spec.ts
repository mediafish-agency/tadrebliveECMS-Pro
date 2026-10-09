import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { Subject, of } from 'rxjs';
import { emptySeo, type CmsPostDto, type CmsPublishRequest, type CmsPublishResponse, type CmsSaveDraftResponse, type CmsSavePostDraftRequest } from '@ecms/shared';
import { FakeTimers, flush, httpError } from '../../../shared/site-editor/testing';
import { PostEditorState, postPublishIssues, draftOf } from './post-editor.state';

const L = (ar: string, en: string) => ({ ar, en });

function post(extra: Partial<CmsPostDto> = {}): CmsPostDto {
  return {
    id: 9, kind: 'blog', slug: 'launch', categoryId: null, title: L('الإطلاق', 'Launch'), excerpt: L('', ''), bodyMd: L('نص', 'Text'),
    bodyPublished: L('نص', 'Text'), coverMediaId: null, authorName: null, tags: [], seo: emptySeo(), langs: ['ar', 'en'], status: 'published',
    draftRev: 5, publishAt: null, publishedAt: '2026-10-01T08:00:00.000Z', featured: false, ...extra,
  };
}

function harness(start: CmsPostDto = post()) {
  const timers = new FakeTimers();
  const puts: { rev: number; body: CmsSavePostDraftRequest; res: Subject<CmsSaveDraftResponse> }[] = [];
  const publishes: { body: CmsPublishRequest; res: Subject<CmsPublishResponse> }[] = [];
  const refused: unknown[] = [];
  const failed: unknown[] = [];
  const state = new PostEditorState({
    api: {
      load: () => of(structuredClone(start)),
      save: (_id, rev, body) => {
        const res = new Subject<CmsSaveDraftResponse>();
        puts.push({ rev, body: structuredClone(body), res });
        return res;
      },
      publish: (_id, body) => {
        const res = new Subject<CmsPublishResponse>();
        publishes.push({ body, res });
        return res;
      },
    },
    timers,
    delayMs: 800,
    onSlugRefused: (e) => refused.push(e),
    onSaveFailed: (e) => failed.push(e),
  });
  const ok = async (i: number, rev: number) => {
    puts[i]!.res.next({ draftRev: rev, draftUpdatedAt: `t${rev}` });
    puts[i]!.res.complete();
    await flush();
  };
  const tick = async () => {
    timers.advance(800);
    await flush();
  };
  return { state, timers, puts, publishes, refused, failed, ok, tick };
}

describe('PostEditorState', () => {
  it('loads the post and autosaves a change with If-Match', async () => {
    const h = harness();
    await h.state.load(9);
    expect(h.state.publishState()).toBe('published');
    h.state.patch({ title: L('إطلاق ECMS Pro', 'Launch') });
    await h.tick();
    expect(h.puts[0]!.rev).toBe(5);
    expect(h.puts[0]!.body.title).toEqual(L('إطلاق ECMS Pro', 'Launch'));
    await h.ok(0, 6);
    expect(h.state.saver.state()).toBe('saved');
  });

  it('an address another post has (409 cms_slug_taken): shown, the stored one is sent meanwhile, the rest keeps saving', async () => {
    const h = harness();
    await h.state.load(9);
    expect(h.state.storedSlug()).toBe('launch');
    h.state.patch({ slug: 'news' });
    await h.tick();
    expect(h.puts[0]!.body.slug).toBe('news');
    h.puts[0]!.res.error(httpError(409, 'cms_slug_taken'));
    await flush();
    expect(h.state.slugError()).toEqual({ slug: 'news', code: 'cms_slug_taken' });
    expect(h.refused).toHaveLength(1);
    expect(h.failed).toHaveLength(0);
    await h.tick();
    expect(h.puts[1]!.body.slug).toBe('launch');
    await h.ok(1, 6);
    expect(h.state.saver.state()).toBe('saved');
    expect(h.state.storedSlug()).toBe('launch');
    // a new address clears the error and is sent; once saved it is the stored one
    h.state.patch({ slug: 'launch-2026' });
    expect(h.state.slugError()).toBeNull();
    await h.tick();
    expect(h.puts[2]!.body.slug).toBe('launch-2026');
    await h.ok(2, 7);
    expect(h.state.storedSlug()).toBe('launch-2026');
  });

  it('a saved address that is refused again (unchanged) is not worked around', async () => {
    const h = harness();
    await h.state.load(9);
    h.state.patch({ title: L('عنوان', 'Title') });
    await h.tick();
    h.puts[0]!.res.error(httpError(409, 'cms_slug_taken'));
    await flush();
    expect(h.state.slugError()).toBeNull();
    expect(h.state.saver.state()).toBe('error');
    expect(h.failed).toHaveLength(1);
  });

  it('edits mark a live post «تعديلات غير منشورة»; publish saves first and publishes that revision', async () => {
    const h = harness();
    await h.state.load(9);
    h.state.patch({ bodyMd: L('نص جديد', 'New text') });
    expect(h.state.publishState()).toBe('changed');
    const done = h.state.publish({ publishAt: null });
    await flush();
    await h.ok(0, 6);
    expect(h.publishes[0]!.body).toEqual({ draftRev: 6, publishAt: null, note: null });
    h.publishes[0]!.res.next({ versionId: null, versionNo: null, publishedAt: '2026-10-09T10:00:00.000Z', publishAt: null, epoch: 4 });
    h.publishes[0]!.res.complete();
    expect((await done).ok).toBe(true);
    expect(h.state.publishState()).toBe('published');
  });

  it('a scheduled publish reads «مجدولة» until the job runs', async () => {
    const h = harness();
    await h.state.load(9);
    const done = h.state.publish({ publishAt: '2026-10-10T06:00:00.000Z' });
    await flush();
    h.publishes[0]!.res.next({ versionId: null, versionNo: null, publishedAt: null, publishAt: '2026-10-10T06:00:00.000Z', epoch: null });
    h.publishes[0]!.res.complete();
    expect((await done).ok).toBe(true);
    expect(h.state.publishState()).toBe('scheduled');
  });

  it('publish checks: help category, texts per offered language, library images only, SEO lengths', () => {
    const d = draftOf(post({ langs: ['ar', 'en'], bodyMd: L('![x](https://evil.example/x.png)', ''), seo: { ...emptySeo(), title: L('ع'.repeat(61), '') } }));
    const issues = postPublishIssues({ kind: 'help', draft: d });
    expect(issues.map((i) => `${i.path}:${i.lang ?? '-'}:${i.code}`)).toEqual([
      'categoryId:-:required', 'bodyMd:ar:link_unsafe', 'seo.title:ar:seo_title_long', 'bodyMd:en:required',
    ]);
  });
});
