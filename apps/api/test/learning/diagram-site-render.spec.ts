/**
 * L-D + the callout on the public site (site-kit/learning-render.ts; the learn pages of ecms-site):
 *  1. callout: `role="note"`, its tone a class, its label in the page's language, its blocks inside; a callout in a
 *     callout makes the document invalid (nothing rendered);
 *  2. diagram: its SVG `<img>` (carrying the alt) over its background `<img alt="">` — both from
 *     `media[d<id>v<version>]`, THIS center's `/files/t<id>/lrn/…` paths only; missing / another center's / a WebP in the
 *     SVG's place → the alt text;
 *  3. molecule: its SVG `<img>` from `media[mediaId]`, this center's only;
 *  4. the hostile corpus extended: markup and bidi overrides in alts, extra attributes, a `style`, a javascript: path,
 *     a foreign SVG — escaped, refused or dropped;
 *  5. a course page through the site handler (payload → model → view): the new nodes render, and the depth styles are
 *     in the page's `<style>` only when it shows one (every other learn page: the bytes of before).
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import type { CenterSitePayload, LrnDoc } from '@ecms/shared';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import type { CenterHostRow, CenterPublicationRow, CenterPublicationStamp, CenterSource } from '../../src/site/center-source.js';
import { LRN_DOC_DEPTH_CSS, renderLrnDoc, type LrnRenderOpts } from '../../src/site-kit/learning-render.js';
import { demoLearnPayload, lrnImage } from '../site/learn-fixtures.js';

const T = 7;
const svgPath = (tenantId: number, n: number) => {
  const sha = n.toString(16).padStart(2, '0').repeat(32);
  return `/files/t${tenantId}/lrn/${sha.slice(0, 2)}/${sha}.svg`;
};
const MEDIA = {
  31: [{ w: 180, path: svgPath(T, 31) }],
  32: [{ w: 180, path: svgPath(T + 1, 32) }],
  33: [{ w: 640, path: lrnImage(T, 33, 640) }],
  d5v2: [{ w: 800, path: svgPath(T, 41) }, { w: 640, path: lrnImage(T, 42, 640) }, { w: 1280, path: lrnImage(T, 42, 1280) }],
  d6v1: [{ w: 800, path: svgPath(T, 43) }],
  d7v1: [{ w: 800, path: svgPath(T + 1, 44) }],
  d8v1: [{ w: 800, path: lrnImage(T, 45, 640) }],
} as unknown as LrnRenderOpts['media'];
const opts = (o: Partial<LrnRenderOpts> = {}): LrnRenderOpts => ({ lang: 'ar', tenantId: T, mediaBase: null, media: MEDIA, ...o });
const doc = (...content: unknown[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content } as LrnDoc);
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const diagram = (diagramId: number, version: number, alt = 'دائرة كهربية', width: unknown = 75) => ({ type: 'diagram', attrs: { diagramId, version, alt, width } });
const molecule = (mediaId: number, alt = 'حمض الأسيتيك', width: unknown = 'auto') => ({ type: 'molecule', attrs: { smiles: 'CC(=O)O', mediaId, alt, width } });

describe('the site renderer: callout, diagram, molecule', () => {
  it('a callout: role="note", the tone\'s class and label (AR / EN), its blocks inside', () => {
    const d = doc({ type: 'callout', attrs: { tone: 'warning' }, content: [para('انتبه'), { type: 'blockMath', attrs: { latex: 'V = IR' } }] });
    const ar = renderLrnDoc(d, opts()).html;
    expect(ar).toContain('<div class="lrn-callout lrn-callout-warning" role="note"><p class="lrn-callout-title"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-triangle-alert"/></svg><span>تنبيه</span></p><p dir="auto">انتبه</p><div class="lrn-math-block" dir="ltr">');
    expect(renderLrnDoc(doc({ type: 'callout', attrs: { tone: 'tip' }, content: [para('x')] }), opts({ lang: 'en' })).html).toContain('class="lrn-callout lrn-callout-tip" role="note"><p class="lrn-callout-title"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-sparkles"/></svg><span>Tip</span>');
    expect(renderLrnDoc(doc({ type: 'callout', attrs: { tone: 'note' }, content: [para('x')] }), opts()).html).toContain('<span>ملاحظة</span>');
    // no callout inside a callout: the whole document is refused
    expect(renderLrnDoc(doc({ type: 'callout', attrs: { tone: 'note' }, content: [{ type: 'callout', attrs: { tone: 'tip' }, content: [para('x')] }] }), opts()).html).toBe('');
  });

  it('a diagram: the SVG over its background picture, both this center\'s; missing / foreign / not an SVG → the alt text', () => {
    const out = renderLrnDoc(doc(diagram(5, 2)), opts()).html;
    expect(out).toBe(`<div class="prose lrn-doc"><figure class="lrn-img lrn-diagram lrn-w-75"><span class="lrn-diagram-box"><img class="lrn-diagram-bg" src="${lrnImage(T, 42, 1280)}" srcset="${lrnImage(T, 42, 640)} 640w, ${lrnImage(T, 42, 1280)} 1280w" sizes="(max-width: 760px) 100vw, 720px" alt="" loading="lazy" decoding="async"><img class="lrn-diagram-svg" src="${svgPath(T, 41)}" alt="دائرة كهربية" loading="lazy" decoding="async"></span></figure></div>`);
    // without a background: the SVG alone
    expect(renderLrnDoc(doc(diagram(6, 1, 'رسم', 'auto')), opts()).html).toContain(`<figure class="lrn-img lrn-diagram lrn-w-auto"><span class="lrn-diagram-box"><img class="lrn-diagram-svg" src="${svgPath(T, 43)}" alt="رسم"`);
    // through the media CDN
    expect(renderLrnDoc(doc(diagram(6, 1)), opts({ mediaBase: 'https://cdn.example' })).html).toContain(`src="https://cdn.example${svgPath(T, 43)}"`);
    for (const [id, v] of [[5, 1], [7, 1], [8, 1], [99, 1]] as const) {
      const miss = renderLrnDoc(doc(diagram(id, v)), opts()).html;
      expect(miss, `d${id}v${v}`).toContain('<figure class="lrn-img lrn-diagram lrn-w-75 lrn-img-missing"><p class="lrn-img-alt" dir="auto">');
      expect(miss).toContain('<span>دائرة كهربية</span>');
      expect(miss).not.toContain('<img');
    }
  });

  it('a molecule: its SVG as an <img>; another center\'s or a picture in its place → the alt text', () => {
    expect(renderLrnDoc(doc(molecule(31)), opts()).html).toBe(`<div class="prose lrn-doc"><figure class="lrn-img lrn-molecule lrn-w-auto"><img src="${svgPath(T, 31)}" alt="حمض الأسيتيك" loading="lazy" decoding="async"></figure></div>`);
    for (const id of [32, 33, 99]) expect(renderLrnDoc(doc(molecule(id, 'صيغة', 50)), opts()).html, String(id)).toContain('lrn-img-missing');
  });

  it('the hostile corpus: markup and overrides in alts escaped / dropped; extra attributes, a style, foreign paths refused', () => {
    const out = renderLrnDoc(doc(
      diagram(5, 2, '"><img src=x onerror=alert(1)>‮'),
      molecule(31, '<script>alert(2)</script>'),
      { type: 'callout', attrs: { tone: 'note' }, content: [para('<b>⁦عكس⁩</b>')] },
    ), opts()).html;
    expect(out).not.toMatch(/<script|<img src=x|<b>|onerror="/);
    expect(out).toContain('alt="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    expect(out).toContain('alt="&lt;script&gt;alert(2)&lt;/script&gt;"');
    expect(out).not.toMatch(/[‪-‮⁦-⁩]/);
    for (const m of out.matchAll(/\s(?:src|srcset)="([^"]+)"/g)) for (const part of m[1]!.split(', ')) expect(part.split(' ')[0]).toMatch(new RegExp(`^/files/t${T}/lrn/`));
    const refused: unknown[] = [
      doc({ type: 'callout', attrs: { tone: 'danger' }, content: [para('x')] }),
      doc({ type: 'callout', attrs: { tone: 'note', style: 'color:red' }, content: [para('x')] }),
      doc({ type: 'callout', attrs: { tone: 'note' }, content: [] }),
      doc({ type: 'diagram', attrs: { diagramId: 5, version: 2, alt: 'x', width: 75, src: 'javascript:alert(1)' } }),
      doc({ type: 'diagram', attrs: { diagramId: 5, version: 2, alt: '', width: 75 } }),
      doc({ type: 'diagram', attrs: { diagramId: '5', version: 2, alt: 'x', width: 75 } }),
      doc({ type: 'molecule', attrs: { smiles: '<svg onload=alert(1)>', mediaId: 31, alt: 'x', width: 'auto' } }),
      doc({ type: 'molecule', attrs: { smiles: 'CCO', mediaId: 31, alt: 'x', width: 'auto', svg: '<svg/>' } }),
      doc({ type: 'blank', attrs: { id: 'b1' } }),
      doc({ type: 'paragraph', content: [{ type: 'blank', attrs: { id: 'b1' } }] }),
    ];
    for (const d of refused) expect(renderLrnDoc(d, opts()).html, JSON.stringify(d).slice(0, 100)).toBe('');
  });
});

/* ------------------------------------------------------------------ a course page through ecms-site's handler */

const BASE = 'ecms.tadreb.live';
const assets: WebAssets = {
  urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: Buffer.from('<!doctype html><app-root></app-root>'), dir: null,
  center: { css: '/center.css?v=33333333', js: '/site.js?v=22222222', fonts: { rubik: { ar: ['/media/rubik-arabic-wght-normal-A.woff2'] } } },
};

function handlerFor(payload: CenterSitePayload) {
  const row: CenterPublicationRow = { tenantId: T, version: 1, published: true, payloadText: JSON.stringify(payload), publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: '2026-10-11T08:00:00.000Z' };
  const source: CenterSource = {
    resolveHost: async (host: string): Promise<CenterHostRow | null> => (host === `nour.${BASE}` ? { tenantId: T, slug: 'nour', status: 'active', access: 'full' } as CenterHostRow : null),
    publication: async () => row,
    stamp: async (): Promise<CenterPublicationStamp> => ({ version: row.version, published: row.published, publishedAt: row.publishedAt, dataRefreshedAt: row.dataRefreshedAt }),
  };
  const handler = createCenterSiteHandler({
    pool: undefined as never, payloads: new PayloadCache(), html: new HtmlCache(8 * 1024 * 1024), assets, production: true, platformHost: BASE, tenantBaseDomain: BASE,
    log: () => undefined, source, now: () => Date.parse('2026-10-21T10:00:00Z'),
  });
  return async (path: string): Promise<string> => {
    const a = await handler.answer({ method: 'GET', host: `nour.${BASE}`, hostHeader: `nour.${BASE}`, path, search: '', ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as never });
    expect(a?.status, path).toBe(200);
    return a!.body.toString('utf8');
  };
}

describe('a course page with the new nodes (payload → model → view → page)', () => {
  it('renders them, with the depth styles; a page without them keeps the styles of before', async () => {
    const plain = demoLearnPayload();
    const before = await handlerFor(plain)('/learn/math-sec3-online');
    expect(before).not.toContain(LRN_DOC_DEPTH_CSS);
    expect(before).not.toContain('lrn-callout');

    const payload = demoLearnPayload();
    const course = payload.learn!.courses[0]!;
    course.description = doc(
      { type: 'callout', attrs: { tone: 'tip' }, content: [para('ابدأ بالأمثلة المحلولة.')] },
      diagram(5, 2, 'منحنى الدالة'),
      molecule(31, 'ثاني أكسيد الكربون'),
    );
    payload.learn!.docMedia = { ...payload.learn!.docMedia, ...(MEDIA as object) } as NonNullable<typeof payload.learn>['docMedia'];
    const page = await handlerFor(payload)('/learn/math-sec3-online');
    expect(page).toContain(`<style>`);
    expect(page).toContain(LRN_DOC_DEPTH_CSS);
    expect(page).toContain('<div class="lrn-callout lrn-callout-tip" role="note">');
    expect(page).toContain(`<img class="lrn-diagram-svg" src="${svgPath(T, 41)}" alt="منحنى الدالة"`);
    expect(page).toContain(`<img class="lrn-diagram-bg" src="${lrnImage(T, 42, 1280)}"`);
    expect(page).toContain(`<img src="${svgPath(T, 31)}" alt="ثاني أكسيد الكربون"`);
    // the foreign entries never reach the page (the model drops them)
    expect(page).not.toContain(svgPath(T + 1, 44));
    expect(page).not.toContain(svgPath(T + 1, 32));
  });
});
