import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { Subject, firstValueFrom, of, throwError } from 'rxjs';
import {
  CENTER_BLOCK_CATALOG, CENTER_BLOCKS, emptyCenterPageDoc, newCenterSection, stampGuardianConsents,
  type CenterPageDoc, type CenterSection, type CenterSitePageDto, type CmsSaveDraftResponse,
} from '@ecms/shared';
import { PageEditorState } from '../../shared/site-editor/page-editor.state';
import { publishIssues } from '../../shared/site-editor/publish-check';
import { newListItemIn } from '../../shared/site-editor/inspector-model';
import { FakeTimers, flush, httpError } from '../../shared/site-editor/testing';
import { CENTER_BUILT_IN_PATHS, centerEditorApi, centerPublicPath, toEditorPage, withPageLevelIssue } from './center-editor-api';
import { adoptCenterDraft, centerConsentIssues } from './consent';
import type { WebsiteApi } from './website-api';

const L = (ar: string, en = '') => ({ ar, en });

function centerPage(patch: Partial<CenterSitePageDto> = {}): CenterSitePageDto {
  const hero = newCenterSection('hero', 'hero01') as CenterSection;
  (hero.data as { title: unknown }).title = L('مركز النور');
  return {
    id: 12, slug: '', kind: 'home', title: L('الرئيسية', 'Home'), nav: { header: true, footer: false, order: 0 }, langs: ['ar'],
    draft: { ...emptyCenterPageDoc(), sections: [hero] }, draftRev: 3, draftUpdatedAt: '2026-10-11T08:00:00Z', draftUpdatedBy: 1,
    publishedVersionId: null, publishedVersionNo: null, status: 'draft', publishState: 'draft', ...patch,
  };
}

/** The center adapter over a hand-answered WebsiteApi. */
function harness(start = centerPage()) {
  const puts: { id: number; rev: number; body: { draft: CenterPageDoc }; res: Subject<CmsSaveDraftResponse & { draft?: unknown }> }[] = [];
  const publishes: { body: unknown; res: Subject<unknown> }[] = [];
  const web = {
    page: () => of(structuredClone(start)),
    savePage: (id: number, rev: number, body: { draft: CenterPageDoc }) => {
      const res = new Subject<CmsSaveDraftResponse & { draft?: unknown }>();
      puts.push({ id, rev, body: structuredClone(body), res });
      return res;
    },
    publishPage: (_id: number, body: unknown) => {
      const res = new Subject<unknown>();
      publishes.push({ body, res });
      return res;
    },
  } as unknown as WebsiteApi;
  const api = centerEditorApi(web, { siteName: () => L('مركز النور'), englishOn: () => false, quota: () => of({ usedBytes: 0, maxBytes: 1, usedCount: 0, maxCount: 1 }), texts: {} });
  const timers = new FakeTimers();
  let n = 0;
  const state = new PageEditorState({ api, catalog: CENTER_BLOCK_CATALOG, timers, delayMs: 800, newId: () => `new${String(++n).padStart(3, '0')}` });
  const tick = async () => { timers.advance(800); await flush(); };
  return { api, state, puts, publishes, tick };
}

describe('the site editor in scope \'center\' (CENTER_BLOCK_CATALOG over API.website.*)', () => {
  it('loads a center page through the platform-shaped seam; its sections are the center catalog\'s', async () => {
    const h = harness();
    await h.state.load(12);
    expect(h.state.meta()).toMatchObject({ kind: 'home', publishAt: null, legalVersion: null });
    expect(h.state.doc().sections.map((s) => s.type)).toEqual(['hero']);
    expect(h.state.catalog).toBe(CENTER_BLOCK_CATALOG);
    // a center block the platform catalog does not know; a platform block the center catalog refuses
    expect(h.state.addSection('achievements')).toBe('new001');
    expect(h.state.addSection('pricing')).toBeNull();
    expect(h.state.issues().get('new001')?.size).toBe(0);
  });

  it('a save carries the CenterPageDoc with If-Match; a clean doc takes the server\'s stamped draft', async () => {
    const h = harness();
    await h.state.load(12);
    const id = h.state.addSection('achievements')!;
    h.state.setField(id, ['items'], [{ title: L('الأولى'), text: L(''), studentName: L('سارة'), year: '', photo: null, guardianConsent: true, consentStamp: null }]);
    await h.tick();
    expect(h.puts).toHaveLength(1);
    expect(h.puts[0]!.rev).toBe(3);
    const sent = h.puts[0]!.body.draft;
    expect(sent.sections[1]!.type).toBe('achievements');
    const stamped = stampGuardianConsents(sent, null, 5, '2026-10-11T09:00:00Z');
    h.puts[0]!.res.next({ draftRev: 4, draftUpdatedAt: 't4', draft: stamped });
    h.puts[0]!.res.complete();
    await flush();
    const item = (h.state.doc().sections[1]!.data as { items: { consentStamp: unknown }[] }).items[0]!;
    expect(item.consentStamp).toEqual({ at: '2026-10-11T09:00:00Z', by: 5 });
    expect(h.state.saver.rev()).toBe(4);
    expect(h.state.saveState()).toBe('saved');
    expect(centerConsentIssues(h.state.doc().sections[1]!)).toEqual([]);
  });

  it('409 cms_stale_draft: the editor stops saving and offers «إعادة التحميل»', async () => {
    const h = harness();
    await h.state.load(12);
    h.state.setTitle(L('الرئيسية الجديدة'));
    await h.tick();
    h.puts[0]!.res.error(httpError(409, 'cms_stale_draft'));
    await flush();
    expect(h.state.saveState()).toBe('stale');
    h.state.setTitle(L('مرة أخرى'));
    await h.tick();
    expect(h.puts).toHaveLength(1);
  });

  it('publish: the CenterPublishRequest (no schedule); a refusal lists A5\'s issues (details.issues)', async () => {
    const h = harness();
    await h.state.load(12);
    const out = h.state.publish({ note: 'أول نشر' });
    await flush();
    expect(h.publishes[0]!.body).toEqual({ draftRev: 3, note: 'أول نشر' });
    const issues = [{ sectionId: 'hero01', path: 'items.0.guardianConsent', lang: null, code: 'consent_missing' }];
    h.publishes[0]!.res.error(httpError(422, 'site_consent_missing', { issues }));
    expect(await out).toEqual({ ok: false, reason: 'issues', issues });
  });

  it('publish succeeds: the CenterPublishResponse maps onto the editor\'s; the page is published', async () => {
    const h = harness();
    await h.state.load(12);
    const out = h.state.publish();
    await flush();
    h.publishes[0]!.res.next({ versionNo: 1, publishedAt: '2026-10-11T09:30:00Z', siteVersion: 7, payloadBytes: 4000 });
    h.publishes[0]!.res.complete();
    expect(await out).toEqual({ ok: true, result: { versionId: null, versionNo: 1, publishedAt: '2026-10-11T09:30:00Z', publishAt: null, epoch: 7 } });
    expect(h.state.publishState()).toBe('published');
  });
});

describe('the center adapter', () => {
  it('maps the page DTO and the paths of the center\'s pages', () => {
    expect(toEditorPage(centerPage({ kind: 'custom', slug: 'summer' }))).toMatchObject({ kind: 'custom', slug: 'summer', publishAt: null, legalVersion: null });
    expect(centerPublicPath({ kind: 'home', slug: '' })).toBe('/');
    expect(centerPublicPath({ kind: 'courses', slug: '' })).toBe('/courses');
    expect(centerPublicPath({ kind: 'custom', slug: 'summer-camp' })).toBe('/p/summer-camp');
    expect(centerPublicPath({ kind: 'custom', slug: 'Bad Slug' })).toBeNull();
    const { api } = harness();
    expect(api.pageAddress!('custom')).toEqual({ fixed: false, prefix: '' });
    expect(api.pageAddress!('about')).toEqual({ fixed: true });
    expect(api.slugRule!.re.test('summer-camp')).toBe(true);
    expect(api.slugRule!.re.test('a/b')).toBe(false);
    expect(api.canSchedule).toBe(false);
    expect(api.builtInTargets).toEqual([]);
  });

  it('a refusal without listed issues becomes one page-level issue with its own code', async () => {
    const e = withPageLevelIssue(httpError(422, 'site_payload_too_large')) as { error: { details: unknown[] } };
    expect(e.error.details).toEqual([{ sectionId: null, path: '', lang: null, code: 'site_payload_too_large' }]);
    const listed = httpError(422, 'site_consent_missing', { issues: [{ sectionId: 'a', path: 'x', lang: null, code: 'consent_missing' }] });
    expect(withPageLevelIssue(listed)).toBe(listed);
    const web = { publishPage: () => throwError(() => httpError(422, 'site_payload_too_large')) } as unknown as WebsiteApi;
    const api = centerEditorApi(web, { siteName: () => null, englishOn: () => false, quota: () => of({ usedBytes: 0, maxBytes: 1, usedCount: 0, maxCount: 1 }), texts: {} });
    await expect(firstValueFrom(api.publish(1, { draftRev: 1 }))).rejects.toMatchObject({ error: { details: [{ code: 'site_payload_too_large' }] } });
  });
});

describe('the publish check in scope \'center\'', () => {
  it('a center page may stay Arabic only; consent and required fields per offered language; the catalog views are never broken links', () => {
    const ach = newCenterSection('achievements', 'ach001') as CenterSection;
    (ach.data as { items: unknown[] }).items = [{ title: L(''), text: L(''), studentName: L('سارة'), year: '', photo: null, guardianConsent: false, consentStamp: null }];
    const cta = newCenterSection('cta-band', 'cta001') as CenterSection;
    (cta.data as { title: unknown; primary: unknown }).title = L('سجّل');
    (cta.data as { primary: unknown }).primary = { label: L('سجّل الآن'), href: '/courses/math-sec3' };
    const doc = { ...emptyCenterPageDoc(), sections: [ach, cta] };
    const issues = publishIssues({
      doc, langs: ['ar'], page: { title: L('الرئيسية'), kind: 'home' }, catalog: CENTER_BLOCK_CATALOG, bilingualKinds: new Set(),
      builtInPaths: CENTER_BUILT_IN_PATHS, pagePaths: new Set(['/']), sectionIssues: centerConsentIssues,
    });
    expect(issues.map((i) => `${i.sectionId}:${i.code}:${i.path}`)).toEqual(['ach001:required:items.0.title', 'ach001:consent_missing:items.0.guardianConsent']);
  });

  it('a video\'s poster is required, never its alt text (decoration inside the named link; the captured poster has none) — Q3-B6', () => {
    const { api } = harness();
    const video = (poster: { mediaId: number } | null) => {
      const s = newCenterSection('video', 'vid001') as CenterSection;
      Object.assign(s.data, { youtubeId: 'dQw4w9WgXcQ', title: L('جولة في المركز', 'A tour'), poster });
      return s;
    };
    const about = newCenterSection('about', 'abt001') as CenterSection;
    Object.assign(about.data, { title: L('عن المركز', 'About'), body: L('نص', 'Text'), media: { mediaId: 5 } });
    const check = (...sections: CenterSection[]) => publishIssues({
      doc: { ...emptyCenterPageDoc(), sections }, langs: ['ar', 'en'], catalog: CENTER_BLOCK_CATALOG, bilingualKinds: new Set(),
      media: new Map([[5, { alt: L('', '') }]]), decorativeMedia: api.decorativeMedia,
    }).map((i) => `${i.sectionId}:${i.code}:${i.path}:${i.lang}`);
    expect(check(video({ mediaId: 5 }))).toEqual([]);
    expect(check(video(null))).toEqual(['vid001:required:poster:null']);
    expect(check(about)).toEqual(['abt001:alt_missing:media:ar', 'abt001:alt_missing:media:en']);
  });
});

describe('a new list item is valid against the section\'s schema', () => {
  const parse = (x: unknown) => CENTER_BLOCK_CATALOG.parseSection(x);
  it('an achievement\'s optional «العام» starts as \'\' (the schema refuses null), a news item\'s date as today', () => {
    const ach = newCenterSection('achievements', 'ach001');
    const list = CENTER_BLOCKS.achievements.fields.find((f) => f.key === 'items')!;
    const item = newListItemIn(list, ach, ['items'], parse, '2026-10-11') as Record<string, unknown>;
    expect(item['year']).toBe('');
    expect(parse({ ...ach, data: { ...ach.data, items: [item] } }).success).toBe(true);

    const news = newCenterSection('news', 'new001');
    const newsList = CENTER_BLOCKS.news.fields.find((f) => f.key === 'items')!;
    const n = newListItemIn(newsList, news, ['items'], parse, '2026-10-11') as Record<string, unknown>;
    expect(n['date']).toBe('2026-10-11');
  });

  it('the center\'s own draft adoption: clean → the server\'s doc', () => {
    const a = { ...emptyCenterPageDoc(), sections: [] };
    const b = { ...emptyCenterPageDoc(), sections: [newCenterSection('hero', 'hero02') as CenterSection] };
    expect(adoptCenterDraft(a, b, true)).toBe(b);
  });
});
