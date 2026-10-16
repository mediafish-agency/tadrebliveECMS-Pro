import { describe, expect, it } from 'vitest';
import { DEFAULT_CENTER_SITE_SETTINGS, SITE_THEMES, SITE_THEME_KEYS, type CenterSiteSettingsDto } from '@ecms/shared';
import { checkDraft, contrastIssueKey, normalizeHex, pickTheme, previewTokens, radiusPx, sameChoice, starterAppliesTheme, themeDefaults, themeDraftOf, themeEditable } from './theme-model';

const settings = (patch: Partial<CenterSiteSettingsDto> = {}) => ({ ...DEFAULT_CENTER_SITE_SETTINGS, draftRev: 1, updatedAt: '', ...patch }) as CenterSiteSettingsDto;

describe('theme gallery model', () => {
  it('each of the four themes passes the AA check with its own colours', () => {
    expect(SITE_THEME_KEYS).toEqual(['signal', 'academic', 'fresh', 'minimal']);
    for (const k of SITE_THEME_KEYS) expect(checkDraft(pickTheme(k))).toMatchObject({ ok: true, issues: [] });
  });

  it('the draft starts from the settings: the theme key and the center\'s choice over it', () => {
    const d = themeDraftOf(settings({ themeKey: 'academic', tokens: { primary: '#123456', accent: '#B8892D', radius: 'l', fontPair: 'tajawal' } }));
    expect(d).toEqual({ key: 'academic', choice: { primary: '#123456', accent: '#B8892D', radius: 'l', fontPair: 'tajawal' } });
    expect(themeDraftOf(null)).toEqual({ key: 'signal', choice: themeDefaults('signal') });
    expect(themeDraftOf(settings({ themeKey: 'nope' as never })).key).toBe('signal');
  });

  it('picking another theme starts from its own colours, corners and font', () => {
    expect(pickTheme('fresh').choice).toEqual({ primary: '#0F766E', accent: '#E8634A', radius: 'l', fontPair: 'tajawal' });
    expect(sameChoice(pickTheme('fresh'), { key: 'fresh', choice: { ...themeDefaults('fresh'), primary: '#0f766e' } })).toBe(true);
    expect(sameChoice(pickTheme('fresh'), pickTheme('minimal'))).toBe(false);
  });

  it('hex colours are normalized; anything else is refused', () => {
    expect(normalizeHex('#1f3a68')).toBe('#1F3A68');
    expect(normalizeHex('1F3A68')).toBe('#1F3A68');
    expect(normalizeHex(' #abc ')).toBe('#AABBCC');
    for (const bad of ['', '#12345', 'red', '#GGGGGG', '#1234567']) expect(normalizeHex(bad)).toBeNull();
  });

  it('a palette failing WCAG AA is refused with each failing pair, its ratio and the minimum (the save stays off)', () => {
    const yellow = { key: 'academic' as const, choice: { ...themeDefaults('academic'), primary: '#F5D90A' } };
    const check = checkDraft(yellow);
    expect(check.ok).toBe(false);
    expect(check.issues.map((i) => i.pair)).toEqual(['primary-surface']);
    expect(check.issues[0]!.ratio).toBeLessThan(3);
    const text = contrastIssueKey(check.issues[0]!);
    expect(text.key).toBe('website.theme.contrast.primary-surface');
    expect(text.params.min).toBe('3');
    expect(Number(text.params.ratio)).toBeCloseTo(check.issues[0]!.ratio, 2);
    // a pale accent fails on the page background too
    const pale = checkDraft({ key: 'signal', choice: { ...themeDefaults('signal'), accent: '#F2F2F2' } });
    expect(pale.issues.map((i) => i.pair)).toContain('accent-surface');
    // a bad colour is no palette at all
    expect(checkDraft({ key: 'signal', choice: { ...themeDefaults('signal'), primary: 'red' } })).toEqual({ ok: false, tokens: null, issues: [] });
  });

  it('the preview renders even a failing palette, with the theme\'s fixed header / button / shadow styles', () => {
    const t = previewTokens({ key: 'academic', choice: { ...themeDefaults('academic'), primary: '#F5D90A' } });
    expect(t).toMatchObject({ primary: '#F5D90A', headerStyle: SITE_THEMES.academic.headerStyle, buttonShape: 'square' });
    expect(t.onPrimary).toBe(SITE_THEMES.academic.tokens.ink);
    expect([radiusPx('none'), radiusPx('s'), radiusPx('pill')]).toEqual([0, 4, 999]);
  });
});

describe('«إنشاء موقع مبدئي» and the theme picked (Q3-B5; the server\'s rule, cms/center/starter.ts)', () => {
  it('no pages: the theme picked becomes the site\'s; pages exist: only when their drafts are replaced too', () => {
    const page = (status: 'draft' | 'archived') => ({ status }) as never;
    expect(starterAppliesTheme(null, false)).toBe(true);
    expect(starterAppliesTheme([], false)).toBe(true);
    expect(starterAppliesTheme([page('archived')], false)).toBe(true);
    expect(starterAppliesTheme([page('draft')], false)).toBe(false);
    expect(starterAppliesTheme([page('draft')], true)).toBe(true);
  });
});

describe('«التصميم» is editable only once the saved settings are known (the final follow-up)', () => {
  it('site:edit AND the settings loaded — while they load, an edit would be replaced by them when they arrive', () => {
    const settings = { ...DEFAULT_CENTER_SITE_SETTINGS } as unknown as CenterSiteSettingsDto;
    expect(themeEditable(true, null)).toBe(false);
    expect(themeEditable(true, undefined)).toBe(false);
    expect(themeEditable(true, settings)).toBe(true);
    expect(themeEditable(false, settings)).toBe(false);
  });
});
