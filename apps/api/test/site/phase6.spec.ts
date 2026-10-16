/**
 * Phase 6 (the marketing launch, docs/PHASE6-MARKETING-PLAN.md): the five new mock screens, the items' «جديد» badge, the
 * sales contact from cms_globals.contact (the floating WhatsApp button, the phones' CTA bar, the contact block, the
 * footer's line) and what stays unchanged (the CSP, no script, no third-party request).
 */
import { describe, expect, it } from 'vitest';
import { MOCK_SCREENS, SITE_BLOCKS, type SiteGlobalsView, type SiteSection, type SiteView } from '@ecms/shared';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument } from '../../src/site-kit/api.js';
import { buildCsp } from '../../src/site-kit/csp.js';
import { ICONS } from '../../src/site-kit/icons.js';
import { phoneDigits, phoneDisplay } from '../../src/site-kit/url.js';
import { GLOBALS, MEDIA, ORIGIN, POSTS, SETTINGS, docOf, draft, l, live, page, plans, showcaseSections } from './fixtures.js';

const SALES = '+201125353363';
const CONTACT = { phones: [SALES], whatsapp: SALES, email: null, address: l('', ''), hours: l('', '') } as SiteGlobalsView['contact'];
const WITH_CONTACT: SiteGlobalsView = { ...GLOBALS, contact: CONTACT };
const WA_AR = `https://wa.me/201125353363?text=${encodeURIComponent('مرحبًا، أريد معرفة المزيد عن ECMS Pro')}`;
const WA_EN = `https://wa.me/201125353363?text=${encodeURIComponent('Hello, I would like to know more about ECMS Pro')}`;

const hero = () => showcaseSections().find((s) => s.type === 'hero' && s.variant === 'split')!;
const mainOf = (html: string) => html.slice(html.indexOf('<main id="main">'), html.indexOf('</main>'));
const dockOf = (html: string) => /<aside class="dock[^"]*"[^>]*>.*?<\/aside>/s.exec(html)?.[0] ?? '';
const mockSection = (screen: string, device: 'laptop' | 'phone' | 'none' = 'laptop') => ({
  id: `mock${screen.replace(/-/g, '')}`, type: 'mock-screen', data: { screen, device, title: l('', ''), caption: l('', '') },
});

describe('the Phase 6 mock screens', () => {
  it('draws each new screen in its frame, named, in both languages, with no script and only known icons', () => {
    const frames: Record<string, RegExp> = {
      chat: /<div class="device-browser">.*alnour\.ecms\.tadreb\.live\/chat<\/span>.*<div class="ui chat"/s,
      'wa-status': /<div class="phone-set"><div class="device-phone">.*<div class="ui wa wast".*<div class="p6-aside"><div class="ui ticks"/s,
      'center-site': /<div class="device-browser">.*alnour\.ecms\.tadreb\.live<\/span>.*<div class="ui csite"/s,
      portal: /<div class="phone-set"><div class="device-phone">.*<div class="ui portal".*<div class="p6-aside"><div class="ui pcode"/s,
      subscription: /<div class="device-browser">.*alnour\.ecms\.tadreb\.live\/subscription<\/span>.*<div class="ui subs"/s,
    };
    for (const screen of ['chat', 'wa-status', 'center-site', 'portal', 'subscription'] as const) {
      expect(MOCK_SCREENS).toContain(screen);
      for (const lang of ['ar', 'en'] as const) {
        const r = renderPlatformPage(live(page(docOf([hero(), mockSection(screen)])), { lang, path: lang === 'ar' ? '/' : '/en' }));
        const main = mainOf(r.html);
        expect(main, `${screen} ${lang}`).toMatch(frames[screen]!);
        expect(main).toMatch(new RegExp(`<figure class="mock-fig is-[a-z]+(?: has-aside)? m-${screen} reveal" aria-label="[^"]+">`));
        expect(main).not.toContain('<script');
        // every icon the drawing uses is in the sprite
        for (const m of main.matchAll(/href="#i-([a-z0-9-]+)"/g)) expect(Object.hasOwn(ICONS, m[1]!), m[1]).toBe(true);
      }
    }
  });

  it('keeps the WhatsApp messages Arabic on the English pages and uses the live template texts', () => {
    const en = mainOf(renderPlatformPage(live(page(docOf([hero(), mockSection('wa-status'), mockSection('chat')])), { lang: 'en', path: '/en' })).html);
    expect(en).toContain('<div class="ui wa wast" style="--w:28" lang="ar" dir="rtl">');
    expect(en).toContain('<span class="tx" lang="ar" dir="rtl">السيد ولي أمر الطالب المحترم،');
    // the absence template (packages/shared/src/whatsapp-templates.ts), the statuses of chat.msg.status.*
    const ar = mainOf(renderPlatformPage(live(page(docOf([hero(), mockSection('wa-status')])))).html);
    expect(ar).toContain('نحيط سيادتكم علمًا بغياب الطالب يوسف أحمد محمود عن حصة رياضيات الثالث الثانوي');
    for (const s of ['تم الإرسال', 'تم التسليم', 'تمت القراءة']) expect(ar).toContain(s);
  });

  it('draws the mock field options for every screen the catalog accepts', () => {
    const mock = SITE_BLOCKS['mock-screen'].fields.find((f) => f.key === 'screen')!;
    expect(mock.options!.map((o) => o.value)).toEqual([...MOCK_SCREENS]);
    for (const o of mock.options!) { expect(o.label.ar).not.toBe(''); expect(o.label.en).not.toBe(''); }
  });

  it('adds the guardian’s reply to the hero stage (the read marks message in «محادثات واتساب»)', () => {
    const main = mainOf(renderPlatformPage(live(page(docOf([hero()])))).html);
    expect(main).toMatch(/<figure class="stage">.*<div class="stage-inbox" aria-hidden="true"><div class="ui inbox"[^>]*>.*محادثات واتساب.*<\/figure>/s);
    expect(main).toContain('<svg class="i tick read"><use href="#i-check-check"/></svg>');
  });
});

describe('the item badge («جديد»)', () => {
  const badged = (type: string, variant: string, items: Record<string, unknown>[]) => {
    const s = showcaseSections().find((x) => x.type === type && x.variant === variant)! as SiteSection;
    const data = structuredClone(s.data) as Record<string, unknown>;
    const key = type === 'product-tour' ? 'tabs' : 'items';
    data[key] = (data[key] as Record<string, unknown>[]).slice(0, items.length).map((it, i) => ({ ...it, ...items[i] }));
    return { ...s, data };
  };
  const NEW = l('جديد', 'New');

  it('renders a small pill after the title of a grid item, a bento tile, a row and a tour tab; none when absent or empty', () => {
    for (const [type, variant] of [['feature-grid', 'cards'], ['feature-bento', 'default'], ['feature-rows', 'alternate'], ['feature-rows', 'pairs'], ['product-tour', 'tabs']] as const) {
      for (const lang of ['ar', 'en'] as const) {
        const s = badged(type, variant, [{ badge: NEW }, { badge: l('', '') }, {}]);
        const main = mainOf(renderPlatformPage(live(page(docOf([hero(), s])), { lang, path: lang === 'ar' ? '/' : '/en' })).html);
        const pills = main.match(/<span class="tag tag-new">([^<]*)<\/span>/g) ?? [];
        expect(pills, `${type} ${variant} ${lang}`).toEqual([`<span class="tag tag-new">${NEW[lang]}</span>`]);
      }
    }
  });

  it('marks a badged bento tile without a picture, escapes the badge, and lets «قريبًا» win', () => {
    const s = badged('feature-bento', 'default', [
      { badge: l('<b>جديد</b>', 'New'), visual: null, mock: null, media: null, icon: 'messages-square' },
      { badge: NEW, soon: true },
    ]);
    const main = mainOf(renderPlatformPage(live(page(docOf([hero(), s])))).html);
    expect(main).toMatch(/<a class="tile [^"]*tile-plain is-new reveal"|<div class="tile [^"]*tile-plain is-new reveal"/);
    expect(main).toContain('<span class="tag tag-new">&lt;b&gt;جديد&lt;/b&gt;</span>');
    expect(main).toContain('<span class="tile-mark" aria-hidden="true"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-messages-square"/></svg></span>');
    // the second tile is unreleased: the neutral «قريبًا» tag, never the red pill
    expect(main.match(/tag-new/g)?.length).toBe(1);
    expect(main).toContain('tag-soon');
  });

  it('lays rows without any picture out as cards', () => {
    const s = badged('feature-rows', 'stacked', [{ mock: null, media: null }, { mock: null, media: null }]);
    expect(mainOf(renderPlatformPage(live(page(docOf([hero(), s])))).html)).toContain('<div class="rows rows-stacked rows-text">');
  });
});

describe('the sales contact (cms_globals.contact)', () => {
  const home = (over: Parameters<typeof live>[1] = {}) => renderPlatformPage(live(page(docOf([hero()])), { globals: WITH_CONTACT, ...over }));

  it('reads phone numbers people type', () => {
    expect(phoneDigits('+20 11 2535 3363')).toBe('201125353363');
    expect(phoneDigits('01125353363')).toBe('201125353363');
    expect(phoneDigits('201125353363')).toBe('201125353363');
    for (const bad of [null, '', '123', 'tel:+2011', '+0011 2535 3363']) expect(phoneDigits(bad)).toBeNull();
    expect(phoneDisplay('201125353363')).toBe('+20 11 2535 3363');
    expect(phoneDisplay('966501234567')).toBe('+966501234567');
  });

  it('puts the floating WhatsApp button and the phones’ CTA bar on a marketing page: plain wa.me links, no script', () => {
    for (const [lang, wa] of [['ar', WA_AR], ['en', WA_EN]] as const) {
      const dock = dockOf(home({ lang, path: lang === 'ar' ? '/' : '/en' }).html);
      expect(dock).toContain(`<a class="wa-fab" href="${wa.replace(/&/g, '&amp;')}" rel="noopener" target="_blank">`);
      expect(dock).toContain(lang === 'ar' ? 'تواصل عبر واتساب' : 'Chat on WhatsApp');
      expect(dock).toMatch(lang === 'ar' ? /aria-label="تواصل سريع"/ : /aria-label="Quick contact"/);
      // the same target as the header's CTA (the signup is the SPA's, one URL for both languages)
      expect(dock).toContain('<a class="btn btn-primary" href="/signup">');
      expect(dock).toContain('class="btn btn-secondary cta-bar-wa"');
      expect(dock).not.toMatch(/<script|onclick|data-track/);
    }
  });

  it('sends the CTA bar to the demo request when signup is off', () => {
    const dock = dockOf(home({ settings: { ...SETTINGS, signupMode: 'off' } }).html);
    expect(dock).toContain('<a class="btn btn-primary" href="/demo">');
  });

  it('shows no WhatsApp button without the global, on form / help / legal pages, nor in the preview', () => {
    expect(dockOf(home({ globals: { ...WITH_CONTACT, contact: { ...CONTACT!, whatsapp: null } } }).html)).not.toContain('wa-fab');
    expect(dockOf(home({ globals: GLOBALS }).html)).not.toContain('wa.me');
    const form = showcaseSections().find((s) => s.type === 'lead-form')!;
    expect(dockOf(renderPlatformPage(live(page(docOf([hero(), form]), { kind: 'contact', slug: 'contact' }), { globals: WITH_CONTACT })).html)).toBe('');
    expect(dockOf(renderPlatformPage(live(page(docOf([hero()]), { kind: 'legal', slug: 'legal/terms' }), { globals: WITH_CONTACT })).html)).toBe('');
    expect(dockOf(renderPreviewDocument(draft(page(docOf([hero()])), { globals: WITH_CONTACT })).html)).toBe('');
    const help: SiteView = { kind: 'help-hub' };
    const r = renderPlatformView({
      lang: 'ar', path: '/help', origin: ORIGIN, globals: WITH_CONTACT, plans: plans(true), settings: SETTINGS, media: MEDIA, posts: POSTS,
      view: help, baseDomain: 'ecms.tadreb.live', preview: false, csp: 'site',
    });
    expect(dockOf(r.html)).toBe('');
  });

  it('lists the WhatsApp and the phone beside the contact form, and the footer’s line on every page', () => {
    const form = showcaseSections().find((s) => s.type === 'lead-form' && s.variant === 'split')!;
    const html = renderPlatformPage(live(page(docOf([hero(), form]), { kind: 'contact', slug: 'contact' }), { globals: WITH_CONTACT })).html;
    const aside = /<div class="form-aside">(.*?)<\/div>/s.exec(mainOf(html))?.[1] ?? '';
    expect(aside).toMatch(/<a class="contact-way" href="https:\/\/wa\.me\/201125353363\?text=[^"]+" rel="noopener" target="_blank">/);
    expect(aside).toContain('<a class="contact-way" href="tel:+201125353363">');
    expect(aside).toContain('<bdi class="cw-v" dir="ltr">+20 11 2535 3363</bdi>');
    expect(aside.indexOf('wa.me')).toBeLessThan(aside.indexOf('tel:'));
    const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
    expect(footer).toContain('<ul class="footer-contact" role="list"');
    expect(footer).toContain('<a href="tel:+201125353363">');
    expect(footer).toContain('<bdi dir="ltr">+20 11 2535 3363</bdi>');
    // without the globals: the platform's sales WhatsApp (brand settings) still answers beside the form
    const before = renderPlatformPage(live(page(docOf([hero(), form]), { kind: 'contact', slug: 'contact' }), { globals: { ...GLOBALS, contact: null } })).html;
    expect(mainOf(before)).toContain('https://wa.me/201000000000?text=');
    expect(before).not.toContain('footer-contact');
  });

  it('leaves the CSP exactly as it was: links only, no new origin', () => {
    const r = home();
    expect(r.headers['Content-Security-Policy']).toBe(buildCsp('site'));
    expect(r.headers['Content-Security-Policy']).not.toContain('wa.me');
    // nothing the page loads leaves the origin (the wa.me links are plain anchors)
    expect(r.html).not.toMatch(/<(?:script|img|link|iframe)[^>]+(?:src|href)="https?:\/\/(?!ecms\.tadreb\.live)/);
  });
});
