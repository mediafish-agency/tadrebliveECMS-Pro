/**
 * Every PLATFORM block of the catalog renders (src/site-kit/blocks/*.ts) — from its defaults and from the copy deck's
 * content, in every layout, Arabic and English, live and in the preview — never throws, keeps its section id in the DOM,
 * and escapes whatever an editor typed. Plus the page-level rules of DESIGN §9: one h1, the bands, the data blocks.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE_BLOCK_TYPES, emptyPageDoc, newSection, parsePageDoc, type SitePageDoc, type SiteSection } from '@ecms/shared';
import { renderPlatformPage, renderPreviewDocument, type SitePageView } from '../../src/site-kit/api.js';
import { RENDERED_BLOCK_TYPES } from '../../src/site-kit/blocks/index.js';
import { docOf, draft, l, live, page, plans, showcaseDocs, showcaseSections } from './fixtures.js';
import { XSS_CORPUS, assertInert } from './richtext.spec.js';
import * as bento from '../../src/site-kit/mocks/bento.js';
import * as screens from '../../src/site-kit/mocks/screens.js';
import * as screensP6 from '../../src/site-kit/mocks/screens-p6.js';
import * as steps from '../../src/site-kit/mocks/steps.js';
import * as accountingMock from '../../src/site-kit/mocks/accounting.js';
import { ICONS } from '../../src/site-kit/icons.js';
import { leadSuccessText } from '../../src/site-kit/blocks/conversion.js';

/** The `<main>` of a rendered document. */
/** The copy deck's example center, drawn in the mock screens (a reserved slug: kept out of literal hosts, reserved-slugs.spec). */
const EXAMPLE_CENTER = 'alnour';
const mainOf = (html: string) => html.slice(html.indexOf('<main id="main">'), html.indexOf('</main>'));

/** Every element tag the site markup may contain, and the attribute names site-kit writes. */
const SITE_TAGS = new Set([
  'main', 'section', 'div', 'span', 'p', 'a', 'b', 'i', 'em', 'strong', 'small', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure',
  'figcaption', 'img', 'svg', 'use', 'path', 'rect', 'circle', 'polygon', 'polyline', 'line', 'g', 'bdi', 'input', 'label', 'details', 'summary', 'form', 'button',
  'select', 'option', 'textarea', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'aside', 'hr', 'br', 'nav', 'article', 'header', 'time', 'noscript', 'ellipse', 'defs', 'symbol',
  // 2026-10-29: the interactive «الحسابات» screen's radio group (mocks/index.ts accountingFigure)
  'fieldset', 'legend',
]);
const SITE_ATTRS = new Set([
  'class', 'id', 'href', 'src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding', 'fetchpriority', 'rel', 'target', 'dir', 'lang', 'start', 'scope',
  'role', 'style', 'type', 'name', 'value', 'checked', 'for', 'open', 'hidden', 'method', 'action', 'novalidate', 'required', 'maxlength', 'minlength', 'placeholder',
  'autocomplete', 'inputmode', 'tabindex', 'rows', 'disabled', 'viewbox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'x', 'y',
  'cx', 'cy', 'r', 'rx', 'ry', 'points', 'x1', 'x2', 'y1', 'y2', 'focusable', 'datetime', 'pattern', 'enterkeyhint', 'spellcheck', 'autocapitalize', 'xmlns',
  'transform', 'opacity', 'shape-rendering', 'preserveaspectratio', 'fill-rule', 'clip-rule',
]);

/** The tags and attribute names of site-kit's own drawings (mock screens, icons): trusted static markup. */
function drawingVocabulary(): void {
  const strings: string[] = [];
  const walk = (v: unknown) => { if (typeof v === 'string') strings.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  [bento, screens, screensP6, steps, accountingMock, ICONS].forEach(walk);
  for (const src of strings) {
    for (const m of src.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>/g)) {
      SITE_TAGS.add(m[1]!.toLowerCase());
      for (const a of m[2]!.matchAll(/\s+([^\s=>]+)(?:="[^"]*")?/g)) SITE_ATTRS.add(a[1]!.toLowerCase());
    }
  }
  for (const bad of ['script', 'iframe', 'object', 'embed', 'style', 'link', 'meta', 'base']) expect(SITE_TAGS.has(bad), bad).toBe(false);
  for (const name of SITE_ATTRS) expect(name.startsWith('on'), name).toBe(false);
}
drawingVocabulary();

describe('blocks', () => {
  it('has a renderer for every page block of the catalog', () => {
    expect([...RENDERED_BLOCK_TYPES].sort()).toEqual([...PAGE_BLOCK_TYPES].sort());
  });

  it('renders every block from its defaults (a new, empty section) without throwing', () => {
    for (const type of PAGE_BLOCK_TYPES) {
      const s = newSection(type, `def${type.replace(/-/g, '')}`.slice(0, 24));
      for (const lang of ['ar', 'en'] as const) {
        const r = renderPlatformPage(live(page(docOf([s])), { lang, path: lang === 'ar' ? '/' : '/en' }));
        expect(r.skipped?.filter((x) => x.reason === 'error'), type).toEqual([]);
        expect(r.status).toBe(200);
        // the preview always answers the section's id (click-to-select), even when it has nothing to show yet
        expect(renderPreviewDocument(draft(page(docOf([s])), { lang })).html, type).toContain(`data-section-id="${s.id}"`);
      }
    }
  });

  it('renders the copy-deck showcase (every block × layout × picture) in both languages, live and in the preview', () => {
    const docs = showcaseDocs();
    expect(docs.reduce((n, d) => n + d.sections.length, 0)).toBeGreaterThan(50);
    for (const [lang, doc] of docs.flatMap((d) => (['ar', 'en'] as const).map((lg) => [lg, d] as const))) {
      for (const priced of [false, true]) {
        const r = renderPlatformPage(live(page(doc), { lang, path: lang === 'ar' ? '/' : '/en', plans: plans(priced) }));
        expect(r.skipped ?? [], `${lang} priced=${priced}`).toEqual([]);
        for (const s of doc.sections) expect(r.html, s.id).toContain(`data-section-id="${s.id}"`);
        const main = mainOf(r.html);
        expect(main.match(/<h1[\s>]/g)?.length, 'one h1').toBe(1);
        assertInert(main, SITE_TAGS, SITE_ATTRS);
        expect(main).not.toContain('undefined');
        expect(main).not.toContain('[object');
        expect(main).not.toContain('{{');
      }
      const p = renderPreviewDocument(draft(page(doc), { lang }));
      expect(p.status).toBe(200);
      expect(p.skipped ?? []).toEqual([]);
    }
  });

  it('draws the composed hero stage, every mock screen, bento visual and step visual', () => {
    const html = showcaseDocs().map((d) => renderPlatformPage(live(page(d))).html).join('');
    expect(html).toContain('<figure class="stage">');
    for (const cls of ['ui pos', 'ui sheet', 'ui rc', 'ui results', 'ui wa', 'ui dash', 'ui kiosk', 'ui acct', 'ui cardp']) expect(html, cls).toMatch(new RegExp(`class="${cls}[" ]`));
    expect(html).toContain('otp visual');
    expect(html).toContain('slug visual');
    expect(html).toContain('card-print visual');
    expect(html).toContain(`${EXAMPLE_CENTER}.ecms.tadreb.live/pos`);
    // mock drawings are decorative: hidden from assistive technology, nothing inside focusable
    for (const m of html.matchAll(/<div class="mock-art" aria-hidden="true">([\s\S]*?)<\/figure>/g)) expect(m[1]).not.toMatch(/<(a|button|input)\b|tabindex="0"/);
  });

  it('draws «الحسابات» as an interactive screen: four tabs as a named radio group, each described by its screen, no script (2026-10-29)', () => {
    const html = showcaseDocs().map((d) => renderPlatformPage(live(page(d))).html).join('');
    const figs = [...html.matchAll(/<figure class="mock-fig acc-demo[^"]*"[\s\S]*?<\/figure>/g)].map((m) => m[0]);
    expect(figs.length).toBeGreaterThanOrEqual(2); // the mock-screen block with and without a device
    const names = new Set<string>();
    for (const f of figs) {
      expect(f).toMatch(/<fieldset class="acc-set"><legend>[^<]+<\/legend>/);
      const radios = [...f.matchAll(/<input class="acc-radio" type="radio" name="([^"]+)" id="([^"]+)" aria-describedby="([^"]+)"( checked)?>/g)];
      expect(radios).toHaveLength(4);
      expect(radios.filter((r) => r[4])).toHaveLength(1);
      expect(new Set(radios.map((r) => r[1])).size).toBe(1);
      names.add(radios[0]![1]!);
      for (const r of radios) {
        expect(f).toContain(`<label for="${r[2]}">`);
        expect(f).toContain(`<p class="sr-only" id="${r[3]}">`);
      }
      expect([...f.matchAll(/class="ui acc /g)]).toHaveLength(4);
      expect(f).not.toMatch(/<script|\son[a-z]+=/i);
    }
    expect(names.size).toBe(figs.length); // one group per figure: two on a page never share a name
    // the static picture elsewhere (a bento tile): its first screen, no control
    expect(accountingMock.ACC_PANELS.map((p) => p.key)).toEqual(['shift', 'cash', 'income', 'trial']);
  });

  it('draws every mock screen at a fixed design size, as the first child of its frame (DESIGN §9.6)', () => {
    // laid out at 1em = 10px, --w × --h em, and scaled to the frame by CSS: each drawing declares both (the frame keeps
    // the scaled --h); the phone screens and the printed card take their height from their frame's proportions
    const derived = new Set(['wa', 'results', 'cardp', 'portal']);
    const drawings: string[] = [];
    const walk = (v: unknown) => { if (typeof v === 'string') drawings.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    [bento, screens, screensP6, steps, accountingMock].forEach(walk);
    let n = 0;
    for (const src of drawings) {
      for (const m of src.matchAll(/<div class="ui ([a-z-]+)(?: [a-z-]+)*"([^>]*)>/g)) {
        n++;
        const style = /style="([^"]*)"/.exec(m[2]!)?.[1] ?? '';
        if (derived.has(m[1]!)) expect(style, m[0]).not.toMatch(/--h:/);
        else expect(style, m[0]).toMatch(/^--w:[^;]+;--h:\d+(\.\d+)?(;--h-narrow:\d+(\.\d+)?)?$/);
      }
    }
    // 38 before Phase 6, + AR and EN of: chat, wa-status and its statuses, center-site, portal and its code, subscription,
    // the stage's inbox card; 2026-10-29: + AR and EN of «الحسابات»'s four screens
    expect(n).toBe(38 + 16 + 8);
    // 100cqi in the CSS is the frame's width: in a rendered page every screen is the first child of a size container
    const html = showcaseDocs().flatMap((d) => (['ar', 'en'] as const).map((lang) => renderPlatformPage(live(page(d), { lang, path: lang === 'ar' ? '/' : '/en' })).html)).join('');
    const uis = html.match(/<div class="ui /g)?.length ?? 0;
    const frames = [...html.matchAll(/<div class="([^"]*)"[^>]*><div class="ui /g)].map((m) => m[1]!);
    expect(uis).toBeGreaterThan(20);
    expect(frames.length).toBe(uis);
    for (const f of frames) expect(f).toMatch(/(^| )(screen|paper-receipt|frame|card-print|p6-aside|stage-inbox)( |$)/);
  });

  it('follows the signup mode: «off» sends trial CTAs to the demo request and drops the duplicate secondary', () => {
    const hero = showcaseSections().find((s) => s.type === 'hero')!;
    const assisted = renderPlatformPage(live(page(docOf([hero]))));
    expect(assisted.html).toContain('href="/signup"');
    expect(assisted.html).toContain('href="/demo"');
    const off = renderPlatformPage(live(page(docOf([hero])), { settings: { ...live(page(docOf([hero]))).settings, signupMode: 'off' } }));
    expect(mainOf(off.html)).not.toContain('href="/signup');
    expect(mainOf(off.html).match(/class="btn btn-(primary|secondary)[^"]*" href="\/demo"/g)?.length).toBe(1);
    // assisted signup has no code to type: the «تم استلام طلبك» card replaces the code boxes
    const steps = showcaseSections().find((s) => s.type === 'steps')!;
    expect(renderPlatformPage(live(page(docOf([steps])))).html).toContain('otp visual received');
    expect(renderPlatformPage(live(page(docOf([steps])), { settings: { ...live(page(docOf([steps]))).settings, signupMode: 'instant' } })).html).not.toContain('received');
  });

  it('binds pricing to the plans: «تواصل معنا» without prices, one money isolate, VAT, the computed saving', () => {
    const cards = showcaseSections().find((s) => s.type === 'pricing' && s.variant === 'cards')!;
    const none = renderPlatformPage(live(page(docOf([cards])), { plans: plans(false) })).html;
    expect(none).toContain('تواصل معنا');
    expect(none).not.toContain('period-year');
    const priced = renderPlatformPage(live(page(docOf([cards])), { plans: plans(true) })).html;
    expect(priced).toContain('<bdi dir="ltr">1,140<small>ج.م</small></bdi>');
    expect(priced).toContain('<bdi dir="ltr">11,400<small>ج.م</small></bdi>');
    expect(priced).toContain('التوفير: <bdi dir="ltr">17%</bdi>'); // 11,400 vs 12 × 1,140 = 13,680
    expect(priced).toContain('الأسعار شاملة ضريبة القيمة المضافة <bdi dir="ltr">14%</bdi>');
    expect(priced).toContain('href="/signup?plan=standard&amp;period=month"');
    const en = renderPlatformPage(live(page(docOf([cards])), { lang: 'en', path: '/en/pricing', plans: plans(true) })).html;
    expect(en).toContain('<bdi dir="ltr"><small>EGP</small> 1,140</bdi>');
  });

  it('draws each plan feature with its own icon from /admin/plans, the check for an unknown or empty icon', () => {
    const cards = showcaseSections().find((s) => s.type === 'pricing' && s.variant === 'cards')!;
    const p = plans(true);
    p.plans[0]!.features = [
      { icon: 'book', text: { ar: 'الكتب والمذكرات', en: 'Books and handouts' } },
      { icon: 'no-such-icon', text: { ar: 'ميزة بلا أيقونة معروفة', en: 'A feature with an unknown icon' } },
      { icon: '', text: { ar: 'ميزة بلا أيقونة', en: 'A feature with no icon' } },
    ];
    const h = renderPlatformPage(live(page(docOf([cards])), { plans: p })).html;
    expect(h).toContain('<li class="has-icon"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-book"/></svg><span>الكتب والمذكرات</span></li>');
    expect(h).toContain('<li>ميزة بلا أيقونة معروفة</li>');
    expect(h).toContain('<li>ميزة بلا أيقونة</li>');
    expect(h).toContain('id="i-book"'); // the page's sprite holds the symbol
  });

  it('never shows a lead form success text\'s {{phone}} raw: a slot site.js fills, a neutral wording without JS (Q1)', () => {
    const ar = leadSuccessText('سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض.', 'ar').html;
    expect(ar).not.toContain('{{');
    expect(ar).toContain('على رقم <bdi data-lead-phone>المحمول الذي أدخلته</bdi> لتحديد موعد العرض.');
    const en = leadSuccessText('{{phone}} gets a call within 1 day; {{phone}} again.', 'en').html;
    expect(en.match(/data-lead-phone/g)).toHaveLength(2);
    expect(en.startsWith('<bdi data-lead-phone>the number you entered</bdi>')).toBe(true);
    expect(leadSuccessText('Our team will call you within one working day.', 'en').html).not.toContain('data-lead-phone');
  });

  it('counts the trial days with the Arabic counted-noun forms (docs/ARABIC-STYLE.md rule 10), the number an isolate', () => {
    const cards = showcaseSections().find((s) => s.type === 'pricing' && s.variant === 'cards')!;
    const teaser = showcaseSections().find((s) => s.type === 'pricing' && s.variant === 'teaser')!;
    const withTrial = (n: number) => {
      const p = plans(false);
      return { ...p, plans: p.plans.map((x) => ({ ...x, trialDays: n })) };
    };
    const line = (n: number, lang: 'ar' | 'en' = 'ar') => {
      const h = renderPlatformPage(live(page(docOf([cards])), { lang, path: lang === 'en' ? '/en/pricing' : '/pricing', plans: withTrial(n) })).html;
      return /<p class="trial-line">.*?<span>(.*?)<\/span><\/p>/s.exec(h)?.[1]?.replace(/<bdi dir="ltr">(\d+)<\/bdi>/g, '$1') ?? null;
    };
    expect(line(14)).toBe('تجربة مجانية 14 يومًا، دون بيانات دفع'); // the approved mock's wording
    expect(line(7)).toBe('تجربة مجانية 7 أيام، دون بيانات دفع');
    expect(line(10)).toBe('تجربة مجانية 10 أيام، دون بيانات دفع');
    expect(line(2)).toBe('تجربة مجانية يومين، دون بيانات دفع');
    expect(line(1)).toBe('تجربة مجانية يومًا واحدًا، دون بيانات دفع');
    expect(line(90)).toBe('تجربة مجانية 90 يومًا، دون بيانات دفع');
    expect(line(7, 'en')).toBe('7-day free trial, no payment details');
    expect(line(0)).toBeNull();
    const tag = (n: number) => /<span class="tag tag-ok">(.*?)<\/span>/s.exec(renderPlatformPage(live(page(docOf([teaser])), { plans: withTrial(n) })).html)?.[1]
      ?.replace(/<bdi dir="ltr">(\d+)<\/bdi>/g, '$1');
    expect([tag(14), tag(5), tag(2), tag(1)]).toEqual(['تجربة 14 يومًا مجانًا', 'تجربة 5 أيام مجانًا', 'تجربة يومين مجانًا', 'تجربة يوم واحد مجانًا']);
  });

  it('a section the catalog no longer accepts, or one hidden in the language, is left out live and flagged in the preview', () => {
    const doc = showcaseDocs()[0]!;
    const hidden = { ...doc.sections[1]!, hidden: { ar: true, en: false } } as SiteSection;
    const bad = { id: 'bad001', type: 'faq', data: { title: 'not bilingual' } } as unknown as SiteSection;
    const d = { ...doc, sections: [doc.sections[0]!, hidden, bad] };
    const r = renderPlatformPage(live(page(d)));
    expect(r.html).not.toContain(`data-section-id="${hidden.id}"`);
    expect(r.html).not.toContain('bad001');
    expect(r.skipped?.map((x) => x.reason).sort()).toEqual(['hidden', 'invalid']);
    const p = renderPreviewDocument(draft(page(d)));
    expect(p.html).toContain(`data-section-id="${hidden.id}"`);
    expect(p.html).toContain('data-section-id="bad001"');
    expect(p.html).toContain('section-flag');
  });

  it('escapes the XSS corpus typed into every text of every block', () => {
    const corpus = XSS_CORPUS.filter((x) => x.length <= 40);
    const poison = (v: unknown, i: { n: number }): unknown => {
      if (Array.isArray(v)) return v.map((x) => poison(x, i));
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (typeof o['ar'] === 'string' && typeof o['en'] === 'string' && Object.keys(o).length === 2) {
          const text = corpus[i.n++ % corpus.length]!;
          return { ar: text, en: text };
        }
        return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, poison(x, i)]));
      }
      return v;
    };
    // a payload longer than a field's cap is replaced by a short one (the section must stay valid to be rendered)
    const SHORT = `<i>"'&`;
    const fit = (sections: unknown[]): SitePageDoc => {
      const r = parsePageDoc({ ...emptyPageDoc(), sections });
      if (r.success) return r.data;
      const copy = structuredClone(sections) as Record<string, unknown>[];
      for (const issue of r.error.issues) {
        if (issue.code !== 'too_big' || issue.path[0] !== 'sections') continue;
        let o: Record<string, unknown> = { sections: copy };
        for (const k of issue.path.slice(0, -1)) o = o[k as string] as Record<string, unknown>;
        o[issue.path[issue.path.length - 1] as string] = SHORT;
      }
      return docOf(copy);
    };
    const all = showcaseSections().map((s) => ({ ...s, data: poison(s.data, { n: 0 }) }));
    const docs = [fit(all.slice(0, 30)), fit([all[0], ...all.slice(30)])];
    for (const [lang, doc] of docs.flatMap((d) => (['ar', 'en'] as const).map((lg) => [lg, d] as const))) {
      const r = renderPlatformPage(live(page(doc, { title: l(corpus[0]!, corpus[1]!) }), { lang }));
      expect(r.skipped ?? []).toEqual([]);
      const main = mainOf(r.html);
      assertInert(main, SITE_TAGS, SITE_ATTRS);
      expect(main).not.toContain('<script');
      expect(r.html.slice(0, r.html.indexOf('<body'))).not.toMatch(/<script>|onerror=alert/);
    }
  });

  it('gives the page one h1: the first hero, else a page hero with the page title', () => {
    const faq = showcaseSections().find((s) => s.type === 'faq')!;
    const r = renderPlatformPage(live(page(docOf([faq]), { kind: 'standard', slug: 'about', title: l('من نحن', 'About us') }), { path: '/about' }));
    expect(r.html.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(r.html).toContain('<h1 id="page-title">من نحن</h1>');
    const twoHeroes = showcaseSections().filter((s) => s.type === 'hero');
    expect(renderPlatformPage(live(page(docOf(twoHeroes)))).html.match(/<h1[\s>]/g)?.length).toBe(1);
  });

  it('alternates white and paper bands, and closes the hero with the trust bar on its paper', () => {
    const pick = (id: string) => showcaseSections().find((s) => s.id === id)!;
    const doc = docOf([pick('herosplit'), pick('statsfacts'), pick('featurerowspairs'), pick('featurebentodefault'), pick('producttourtabs'), pick('stepsrow'), pick('ctabandcontrast')]);
    const html = renderPlatformPage(live(page(doc))).html;
    const band = (id: string) => new RegExp(`<section[^>]*class="([^"]*)"[^>]*data-section-id="${id}"`).exec(html)?.[1] ?? '';
    expect(band('statsfacts')).toContain('trust');
    expect(band('featurerowspairs')).toContain('band-white');
    expect(band('featurebentodefault')).toContain('band-paper');
    expect(band('producttourtabs')).toContain('band-ink');
    expect(band('stepsrow')).toContain('band-white');
    expect(band('ctabandcontrast')).toContain('cta-band');
  });

  it('adds frame-src only on a page with a video facade, and FAQPage JSON-LD from the faq', () => {
    const video = showcaseSections().find((s) => s.type === 'video')!;
    const faq = showcaseSections().find((s) => s.type === 'faq' && s.variant === 'accordion')!;
    const withVideo = renderPlatformPage(live(page(docOf([video]))));
    expect(withVideo.headers['Content-Security-Policy']).toContain('frame-src https://www.youtube-nocookie.com;');
    expect(withVideo.html).toContain('data-youtube="dQw4w9WgXcQ"');
    expect(withVideo.html).not.toMatch(/<iframe/); // the frame loads on click only
    const withFaq = renderPlatformPage(live(page(docOf([faq]))));
    expect(withFaq.headers['Content-Security-Policy']).not.toContain('frame-src');
    expect(withFaq.html).toContain('"@type":"FAQPage"');
  });

  it('renders the CMS seed (C1b) without a failing section, when the seed is in the tree', async () => {
    // SITE_SEED_PAGES points at another checkout's seed (a local check before the integration)
    const seed = process.env['SITE_SEED_PAGES'] ?? resolve(__dirname, '../../src/cms/seed/pages/index.ts');
    if (!existsSync(seed)) return; // the seed lands with C1b; until the integration this branch has none
    const { SEED_PAGES } = (await import(/* @vite-ignore */ seed)) as { SEED_PAGES: readonly SeedPageLike[] };
    expect(SEED_PAGES.length).toBeGreaterThan(10);
    for (const p of SEED_PAGES) {
      const doc = parsePageDoc(p.doc);
      expect(doc.success, p.slug).toBe(true);
      if (!doc.success) continue;
      for (const lang of p.langs) {
        const r = renderPlatformPage(live(page(doc.data, { slug: p.slug, kind: p.kind, title: p.title, langs: p.langs }), { lang }));
        expect(r.skipped?.filter((x) => x.reason !== 'hidden'), `${p.slug} ${lang}`).toEqual([]);
        expect(r.status, p.slug).toBe(p.kind === 'system_404' ? 404 : p.kind === 'system_500' ? 500 : 200);
        expect(mainOf(r.html).match(/<h1[\s>]/g)?.length, `${p.slug} ${lang}: one h1`).toBe(1);
      }
    }
  });
});

/** The fields of C1b's SeedPage the check reads (cms/seed/types.ts). */
interface SeedPageLike {
  slug: string;
  kind: SitePageView['kind'];
  title: { ar: string; en: string };
  langs: ('ar' | 'en')[];
  doc: unknown;
}
