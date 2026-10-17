import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClient } from '@angular/common/http';
import { Injector } from '@angular/core';
import type { BootResponse } from '@ecms/shared';
import { AppContext } from './app-context';

const make = (): AppContext => Injector.create({ providers: [{ provide: HttpClient, useValue: {} }, { provide: AppContext, useClass: AppContext }] }).get(AppContext);
const platform = (extra: Partial<BootResponse>): BootResponse => ({ kind: 'platform', platformHost: 'ecms.tadreb.live', tenant: null, version: '1', ...extra });

afterEach(() => vi.unstubAllGlobals());

describe('AppContext: the platform\'s surface and origins (Phase 7)', () => {
  it('surface and isConsole from the boot; a boot without a surface (an older API) is `both`, today\'s behaviour', () => {
    vi.stubGlobal('location', { origin: 'https://admin.ecms.tadreb.live' });
    const ctx = make();
    expect(ctx.surface()).toBeNull();
    for (const [surface, console] of [['console', true], ['site', false], ['both', true], [undefined, true]] as const) {
      ctx.boot.set(platform({ surface, siteOrigin: 'https://ecms.tadreb.live', consoleOrigin: 'https://admin.ecms.tadreb.live' }));
      expect(ctx.surface()).toBe(surface ?? 'both');
      expect(ctx.isConsole()).toBe(console);
    }
    ctx.boot.set({ kind: 'tenant', platformHost: 'ecms.tadreb.live', tenant: null, version: '1', surface: 'site' });
    expect(ctx.surface()).toBeNull();
    expect(ctx.isConsole()).toBe(false);
  });

  it('siteOrigin: the marketing origin on the platform (whatever host the console runs on), the center\'s own origin on a center', () => {
    vi.stubGlobal('location', { origin: 'https://admin.ecms.tadreb.live' });
    const ctx = make();
    ctx.boot.set(platform({ surface: 'console', siteOrigin: 'https://ecms.tadreb.live', consoleOrigin: 'https://admin.ecms.tadreb.live' }));
    expect(ctx.siteOrigin()).toBe('https://ecms.tadreb.live');
    expect(ctx.consoleOrigin()).toBe('https://admin.ecms.tadreb.live');
    ctx.boot.set(platform({}));
    expect(ctx.siteOrigin()).toBe('https://admin.ecms.tadreb.live'); // an older API: this page's origin, as before
    expect(ctx.consoleOrigin()).toBeNull();
    vi.stubGlobal('location', { origin: 'https://demo.ecms.tadreb.live' });
    const center = make();
    center.boot.set({ kind: 'tenant', platformHost: 'ecms.tadreb.live', tenant: null, version: '1', siteOrigin: 'https://ecms.tadreb.live' });
    expect(center.siteOrigin()).toBe('https://demo.ecms.tadreb.live');
  });
});
