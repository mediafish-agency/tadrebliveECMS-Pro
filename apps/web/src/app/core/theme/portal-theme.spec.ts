import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { DOCUMENT, Injector, signal } from '@angular/core';
import { TUI_DARK_MODE } from '@taiga-ui/core';
import { SITE_FONT_STACKS, SITE_THEMES, SITE_THEME_KEYS, contrastRatio, resolveCenterTheme } from '@ecms/shared';
import { PORTAL_FONT_STACKS, PortalTheme, contrast, mixHex, portalThemeLook, portalThemeVars, readablePrimary, validPortalTheme } from './portal-theme';

describe('the portal\'s center theme (the website\'s tokens)', () => {
  it('mirrors @ecms/shared exactly: the font stacks and the contrast maths', () => {
    expect(PORTAL_FONT_STACKS).toEqual(Object.fromEntries(Object.entries(SITE_FONT_STACKS).map(([k, v]) => [k, v.stack])));
    for (const [a, b] of [['#DC0022', '#FFFFFF'], ['#1F3A68', '#F4F6FA'], ['#0F766E', '#FFFFFF'], ['#777777', '#888888']] as const) {
      expect(contrast(a, b)).toBeCloseTo(contrastRatio(a, b), 10);
    }
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('every theme: the primary is the call to action, links stay AA readable, the font and corners follow the theme', () => {
    for (const key of SITE_THEME_KEYS) {
      const t = resolveCenterTheme(key);
      expect(validPortalTheme(t)).toBe(true);
      const v = portalThemeVars(t);
      expect(v['--tui-background-accent-2']).toBe(t.primary);
      expect(v['--tui-text-primary-on-accent-2']).toBe(t.onPrimary);
      expect(contrast(v['--tui-text-action']!, t.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--portal-primary-on-tint']!, v['--portal-primary-tint']!)).toBeGreaterThanOrEqual(4.5);
      expect(v['--tui-typography-family-text']).toBe(SITE_FONT_STACKS[t.fontPair].stack);
      expect(v['--ecms-font-heading']).toContain(SITE_FONT_STACKS[t.fontPair].stack);
      expect(portalThemeLook(t)).toEqual({ header: SITE_THEMES[key].headerStyle, buttons: SITE_THEMES[key].buttonShape, shadow: SITE_THEMES[key].shadow, font: t.fontPair });
    }
    expect(portalThemeVars(resolveCenterTheme('minimal'))['--ecms-radius-l']).toBe('0px');
    expect(portalThemeVars(resolveCenterTheme('fresh'))['--portal-btn-radius']).toBe('999px'); // pill buttons
    expect(portalThemeVars(resolveCenterTheme('academic'))['--portal-btn-radius']).toBe('4px'); // square buttons
    expect(portalThemeVars(resolveCenterTheme('signal', { radius: 'pill' }))['--ecms-radius-l']).toBe('24px'); // cards stop at 24px
    expect(portalThemeVars(resolveCenterTheme('academic'))['--portal-header-bg']).toBe(SITE_THEMES.academic.tokens.primary); // brand header
  });

  it('a primary that passes the website\'s 3:1 but not 4.5:1 is darkened for small text only', () => {
    const t = resolveCenterTheme('signal', { primary: '#E8634A' });
    expect(contrast(t.primary, t.surface)).toBeLessThan(4.5);
    const link = readablePrimary(t.primary, t.surface, t.ink);
    expect(contrast(link, t.surface)).toBeGreaterThanOrEqual(4.5);
    expect(portalThemeVars(t)['--tui-background-accent-2']).toBe('#E8634A');
    expect(readablePrimary('#1F3A68', '#FFFFFF', '#1B2233')).toBe('#1F3A68');
  });

  it('nothing free-form reaches CSS: a malformed token set is refused', () => {
    const t = resolveCenterTheme('signal');
    expect(validPortalTheme({ ...t, primary: 'red; background: url(x)' })).toBe(false);
    expect(validPortalTheme({ ...t, radius: 'huge' as never })).toBe(false);
    expect(validPortalTheme({ ...t, fontPair: 'comic' as never })).toBe(false);
    expect(validPortalTheme(null)).toBe(false);
  });

  it('applies on <html> only while the portal is shown, forces light mode, and puts everything back', () => {
    const props = new Map<string, string>();
    const classes = new Set<string>();
    const style = {
      colorScheme: 'dark',
      setProperty: (k: string, v: string) => props.set(k, v),
      removeProperty: (k: string) => props.delete(k),
    };
    const doc = { documentElement: { style, classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) } } };
    const dark = signal(true);
    const injector = Injector.create({ providers: [{ provide: DOCUMENT, useValue: doc }, { provide: TUI_DARK_MODE, useValue: dark }, PortalTheme] });
    const theme = injector.get(PortalTheme);

    const release = theme.apply(resolveCenterTheme('fresh'));
    expect(props.get('--tui-background-accent-2')).toBe(SITE_THEMES.fresh.tokens.primary);
    expect(dark()).toBe(false);
    expect(style.colorScheme).toBe('light');
    expect(classes.has('ecms-portal')).toBe(true);
    release();
    expect(props.size).toBe(0);
    expect(dark()).toBe(true);
    expect(style.colorScheme).toBe('dark');
    expect(classes.has('ecms-portal')).toBe(false);
    release(); // idempotent

    // an invalid theme: no property, light mode all the same
    const r2 = theme.apply({ ...resolveCenterTheme('signal'), primary: 'nope' });
    expect(props.size).toBe(0);
    expect(dark()).toBe(false);
    r2();
  });
});
