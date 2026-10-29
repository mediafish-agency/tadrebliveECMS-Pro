import '@angular/compiler'; // JIT for the partially compiled Angular packages (host-guards imports @angular/core; no TestBed)
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PORTAL_TOURS } from '../../features/portal/tour/defs';
import { STAFF_TOURS } from './defs';
import { helpPath, tourHelpUrl } from './help-url';

/** The help center's articles as the copy deck holds them (docs/design/copy/help/NN-*.md): `/help/<category>/<slug>`. */
function deckArticles(): Set<string> {
  const dir = fileURLToPath(new URL('../../../../../../docs/design/copy/help/', import.meta.url));
  return new Set(readdirSync(dir).filter((n) => /^\d\d-.*\.md$/.test(n)).map((n) => {
    const fm = readFileSync(dir + n, 'utf8').split('\n---\n')[0]!;
    const field = (k: string) => new RegExp(`^${k}: (.+)$`, 'm').exec(fm)?.[1]?.trim();
    return `/help/${field('category')}/${field('slug')}`;
  }));
}

const HTTPS = { protocol: 'https:', port: '' };
const DEV = { protocol: 'http:', port: '4300' };

describe('«اقرأ الدليل الكامل» / «دليل هذه الصفحة» in the interface language', () => {
  it('Arabic keeps the article path; English opens it under /en', () => {
    expect(helpPath('/help/admin/center-settings', 'ar')).toBe('/help/admin/center-settings');
    expect(helpPath('/help/admin/center-settings', 'en')).toBe('/en/help/admin/center-settings');
    expect(helpPath('/help', 'en')).toBe('/en/help');
    expect(helpPath('/help?q=1', 'en')).toBe('/en/help?q=1');
  });

  it('leaves other paths alone (never /en/en, never a look-alike prefix)', () => {
    expect(helpPath('/en/help/admin/center-settings', 'en')).toBe('/en/help/admin/center-settings');
    expect(helpPath('/helpful', 'en')).toBe('/helpful');
    expect(helpPath('/features/dashboard', 'en')).toBe('/features/dashboard');
  });

  it('builds the absolute URL on the platform host (platformUrl: the page\'s protocol and port)', () => {
    expect(tourHelpUrl('ecms.tadreb.live', '/help/messages/whatsapp-chat', 'ar', HTTPS)).toBe('https://ecms.tadreb.live/help/messages/whatsapp-chat');
    expect(tourHelpUrl('ecms.tadreb.live', '/help/messages/whatsapp-chat', 'en', HTTPS)).toBe('https://ecms.tadreb.live/en/help/messages/whatsapp-chat');
    expect(tourHelpUrl('ecms.localhost', '/help/admin/notifications', 'en', DEV)).toBe('http://ecms.localhost:4300/en/help/admin/notifications');
  });

  it('every tour\'s guide (staff and portal) is an article of the help center, by its category and slug', () => {
    const articles = deckArticles();
    expect(articles.size).toBeGreaterThan(30);
    for (const d of [...STAFF_TOURS, ...PORTAL_TOURS]) if (d.help) expect(articles.has(d.help), `${d.id}: ${d.help}`).toBe(true);
  });

  it('every staff tour\'s guide is a help article, so English always gets /en/help/<category>/<slug>', () => {
    const helps = STAFF_TOURS.map((d) => d.help).filter((h): h is string => !!h);
    expect(helps.length).toBeGreaterThan(20);
    for (const h of helps) {
      expect(h, h).toMatch(/^\/help\/[a-z-]+\/[a-z0-9-]+$/);
      expect(helpPath(h, 'en')).toBe(`/en${h}`);
    }
  });
});
