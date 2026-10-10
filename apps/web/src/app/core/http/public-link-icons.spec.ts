import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { Injector, computed } from '@angular/core';
import { TUI_ICON_REGISTRY, tuiIconsProvider } from '@taiga-ui/core/tokens';
import { NO_ICON, noReferrerIconResolver, svgDataUrl, type IconFetch } from './public-link-icons';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M6 9h12"/></svg>';
const taigaPath = (icon: string) => `assets/taiga-ui/icons/${icon.replace(/@[a-z]+\./i, '')}.svg`;
const settle = () => new Promise((r) => setTimeout(r, 0));

function fakeFetch(answer: (url: string) => { ok: boolean; body?: string }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: IconFetch = (url, init) => {
    calls.push({ url, init });
    const a = answer(url);
    return Promise.resolve({ ok: a.ok, text: () => Promise.resolve(a.body ?? '') });
  };
  return { fn, calls };
}

describe('the public link pages\' icons: data: URLs fetched without a Referer (Q1-B2)', () => {
  it('an icon masks nothing until its SVG arrives, then its data: URL; one fetch per icon, never with a Referer', async () => {
    const f = fakeFetch(() => ({ ok: true, body: SVG }));
    const resolve = noReferrerIconResolver(taigaPath, f.fn);
    const mask = computed(() => resolve('@tui.printer')); // Taiga resolves inside computed()s
    expect(mask()).toBe(NO_ICON);
    expect(resolve('@tui.printer')).toBe(NO_ICON);
    await settle();
    expect(mask()).toBe(svgDataUrl(SVG));
    expect(f.calls).toEqual([{ url: 'assets/taiga-ui/icons/printer.svg', init: { referrerPolicy: 'no-referrer', credentials: 'omit' } }]);
    expect(resolve('@tui.printer')).toBe(svgDataUrl(SVG));
    expect(f.calls).toHaveLength(1);
  });

  it('the data: URL is the form of Taiga\'s own icon registry (tuiIconsProvider)', () => {
    const registry = Injector.create({ providers: [tuiIconsProvider({ x: SVG })] }).get(TUI_ICON_REGISTRY);
    expect(svgDataUrl(SVG)).toBe(registry['x']);
    expect(NO_ICON.startsWith('"data:image/svg+xml')).toBe(true);
  });

  it('an icon that cannot be fetched stays empty: no second request, never the plain URL', async () => {
    const f = fakeFetch(() => ({ ok: false }));
    const resolve = noReferrerIconResolver(taigaPath, f.fn);
    expect(resolve('@tui.wifi-off')).toBe(NO_ICON);
    await settle();
    expect(resolve('@tui.wifi-off')).toBe(NO_ICON);
    expect(f.calls).toHaveLength(1);
  });

  it('an icon the app registered with its SVG (a data: URL already) is passed through, no request', () => {
    const f = fakeFetch(() => ({ ok: true, body: SVG }));
    const registered = svgDataUrl(SVG);
    const resolve = noReferrerIconResolver(() => registered, f.fn);
    expect(resolve('@tui.anything')).toBe(registered);
    expect(f.calls).toEqual([]);
  });
});
