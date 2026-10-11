/**
 * The center sites' phone numbers (Q3; docs/ARABIC-STYLE.md «أرقام التواصل»): A5 stores the contact phones as E.164
 * (`+201012345678`), the way the staff app stores every phone; an Egyptian visitor reads them the way the staff app
 * shows them (@ecms/shared formatEgPhone, the `phone` pipe): «010 1234 5678», «02 2345 6789» — one left-to-right
 * isolate in both languages — while the link dials E.164 (`tel:+201012345678`). A foreign number stays as written.
 */
import { describe, expect, it } from 'vitest';
import { centerPagePath, type CenterSitePageView, type CenterSitePayload, type Lang } from '@ecms/shared';
import { phoneText, telHref } from '../../src/site-kit/blocks/center/conversion.js';
import { renderCenterPage } from '../../src/site-kit/center-api.js';
import { ORIGIN, demoPayload } from './center-fixtures.js';

const ASSETS = { css: '/center.css?v=c0ffee00', js: '/site.js?v=abcdef01' };

function render(site: CenterSitePayload, kind: CenterSitePageView['kind'], lang: Lang): string {
  const page = site.pages.find((p) => p.kind === kind)!;
  return renderCenterPage({ lang, path: centerPagePath(page, lang)!, origin: ORIGIN, site, page, preview: false, csp: 'site', assets: ASSETS }).html;
}

/** Every `<a href="tel:…">` with its visible text (tags stripped). */
const telLinks = (html: string) => [...html.matchAll(/<a\b[^>]*href="(tel:[^"]+)"[^>]*>(.*?)<\/a>/gs)].map((m) => ({ href: m[1]!, inner: m[2]!, text: m[2]!.replace(/<[^>]+>/g, '') }));

describe('phoneText: the staff app\'s display format for Egyptian numbers', () => {
  it.each([
    ['+201012345678', '010 1234 5678'],
    ['01012345678', '010 1234 5678'],
    ['+20 10 1234 5678', '010 1234 5678'],
    ['00201112345678', '011 1234 5678'],
    ['+20223456789', '02 2345 6789'],
    ['0223456789', '02 2345 6789'],
    ['+2034567890', '03 456 7890'],
    ['+20403334444', '040 333 4444'],
    ['٠١٠١٢٣٤٥٦٧٨', '010 1234 5678'],
  ])('%s → %s', (stored, shown) => expect(phoneText(stored)).toBe(shown));

  it.each([['+971501234567'], ['+44 20 7946 0958'], ['12345']])('a number that is not Egyptian stays as written: %s', (n) => expect(phoneText(n)).toBe(n));

  it('the link still dials E.164', () => {
    expect(telHref('+201012345678')).toBe('tel:+201012345678');
    expect(telHref('01012345678')).toBe('tel:+201012345678');
  });
});

describe('the rendered pages: «010 1234 5678» shown, tel:+20… dialled, left to right', () => {
  const site = demoPayload();
  site.settings.contact = { ...site.settings.contact, phones: ['+201012345678', '+20233456789'], whatsapp: '+201012345678' };

  for (const lang of ['ar', 'en'] as const) {
    it(`the contact block and the footer (${lang})`, () => {
      const html = render(site, 'contact', lang);
      const links = telLinks(html);
      for (const [href, shown] of [['tel:+201012345678', '010 1234 5678'], ['tel:+20233456789', '02 3345 6789']] as const) {
        const mine = links.filter((a) => a.href === href);
        expect(mine.length, `${href}: the contact block and the footer`).toBeGreaterThanOrEqual(2);
        for (const a of mine) {
          expect(a.text).toBe(shown);
          expect(a.inner, 'one left-to-right isolate').toBe(`<bdi dir="ltr">${shown}</bdi>`);
        }
      }
      expect(html.replace(/<script[^>]*>.*?<\/script>/gs, '').replace(/href="[^"]*"/g, ''), 'no E.164 number as visible text').not.toMatch(/\+20\d/);
    });

    it(`the registration form's aside: the first phone (${lang})`, () => {
      const html = render(site, 'register', lang);
      const aside = /<ul class="form-aside"[^>]*>(.*?)<\/ul>/s.exec(html)?.[1] ?? '';
      expect(aside).toContain('href="tel:+201012345678"');
      expect(aside).toContain('<bdi dir="ltr">010 1234 5678</bdi>');
    });
  }

  it('the JSON-LD keeps the international number (schema.org telephone)', () => {
    const html = render(site, 'home', 'ar');
    expect(html).toContain('"telephone":"+201012345678"');
  });
});
