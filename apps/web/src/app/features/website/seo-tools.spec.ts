/**
 * SEO-B — the builder's search-engine tools, pure parts: the verification codes (a pasted tag keeps its code only, the
 * builder's order), the map link (never 0,0), the detailed hours (a new row, the form's check), the course / teacher SEO
 * (sent trimmed, too long refused), the check card (its rows' order and where each is fixed), the canonical origin of
 * the SEO previews, and the browser images' geometry (the logo inside its icon square, the 320 px thumbnail).
 */
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { CENTER_SEO_CHECKS, DEFAULT_CENTER_SITE_SETTINGS, type CenterSeoReadiness, type CenterSiteSettingsDto, type GroupPublicDto } from '@ecms/shared';
import { centerSiteOrigin } from './center-editor-api';
import { groupProblems, groupWrite, seoTooLong, teacherProblems } from './profile-model';
import { containSquare, needsThumb, thumbHeight } from './seo-assets';
import { seoFixLink, seoRows } from './seo-readiness';
import { mapFrom, newHoursRow, settingsForm, settingsProblems, verificationCode, withVerification } from './settings-model';

const L = (ar: string, en = '') => ({ ar, en });
const SETTINGS = { ...DEFAULT_CENTER_SITE_SETTINGS, draftRev: 2, updatedAt: '' } as CenterSiteSettingsDto;

describe('verification codes', () => {
  it('a pasted meta tag keeps its code; spaces and quotes go; empty removes it; the builder\'s order', () => {
    expect(verificationCode('<meta name="google-site-verification" content="AbC_123-xyz" />')).toBe('AbC_123-xyz');
    expect(verificationCode("  <meta name='msvalidate.01' content='0123ABCD'>")).toBe('0123ABCD');
    expect(verificationCode('  "plainCode"  ')).toBe('plainCode');
    let list = withVerification([], 'facebook-domain-verification', 'fb1');
    list = withVerification(list, 'google-site-verification', '<meta name="google-site-verification" content="g1">');
    expect(list).toEqual([{ name: 'google-site-verification', value: 'g1' }, { name: 'facebook-domain-verification', value: 'fb1' }]);
    expect(withVerification(list, 'google-site-verification', '  ')).toEqual([{ name: 'facebook-domain-verification', value: 'fb1' }]);
  });

  it('the form refuses a code the API would refuse (shown under its field)', () => {
    const f = settingsForm(SETTINGS);
    f.seoDefaults = { ...f.seoDefaults, verification: [{ name: 'google-site-verification', value: 'has space' }] };
    expect(settingsProblems(f)).toContain('verification.google-site-verification');
    f.seoDefaults = { ...f.seoDefaults, verification: [{ name: 'google-site-verification', value: 'ok_code-1' }] };
    expect(settingsProblems(f)).toEqual([]);
  });
});

describe('the map link and the detailed hours', () => {
  it('coordinates from the link, else the real ones known before, else none — never 0,0', () => {
    expect(mapFrom('https://www.google.com/maps/place/x/@30.0444,31.2357,17z', null)).toEqual({ lat: 30.0444, lng: 31.2357, url: 'https://www.google.com/maps/place/x/@30.0444,31.2357,17z' });
    expect(mapFrom('https://maps.app.goo.gl/abc', null)).toEqual({ lat: null, lng: null, url: 'https://maps.app.goo.gl/abc' });
    expect(mapFrom('https://maps.app.goo.gl/abc', { lat: 0, lng: 0, url: 'https://maps.app.goo.gl/old' })).toEqual({ lat: null, lng: null, url: 'https://maps.app.goo.gl/abc' });
    expect(mapFrom('https://maps.app.goo.gl/abc', { lat: 30.1, lng: 31.2, url: null })).toEqual({ lat: 30.1, lng: 31.2, url: 'https://maps.app.goo.gl/abc' });
    expect(mapFrom('https://www.google.com/maps/place/x/data=!3d30.05!4d31.21', null)).toMatchObject({ lat: 30.05, lng: 31.21 });
  });

  it('a new row: the working week from 2 to 10 p.m., then a free day; an incomplete row stops the save', () => {
    expect(newHoursRow([])).toEqual({ days: [6, 0, 1, 2, 3, 4], opens: '14:00', closes: '22:00' });
    expect(newHoursRow([{ days: [6, 0, 1, 2, 3, 4], opens: '14:00', closes: '22:00' }])).toEqual({ days: [5], opens: '10:00', closes: '13:00' });
    const f = settingsForm(SETTINGS);
    f.contact = { ...f.contact, openingHours: [{ days: [6], opens: '14:00', closes: '22:00' }] };
    expect(settingsProblems(f)).toEqual([]);
    for (const bad of [{ days: [], opens: '14:00', closes: '22:00' }, { days: [6], opens: '22:00', closes: '14:00' }, { days: [6], opens: '', closes: '14:00' }]) {
      f.contact = { ...f.contact, openingHours: [bad] };
      expect(settingsProblems(f), JSON.stringify(bad)).toContain('hours');
    }
  });
});

describe('a course\'s / teacher\'s own SEO', () => {
  const group: GroupPublicDto = {
    groupId: 1, name: 'G', visible: true, slug: 'math-sec3', title: L('رياضيات'), description: L(''), coverMediaId: null, showFee: null, sort: 0, updatedAt: null,
    seo: { title: L('  مجموعة الرياضيات  '), description: L('وصف ', ' text '), noindex: true },
  };

  it('sent trimmed; past 60 / 160 characters the dialog refuses it (as the API does)', () => {
    expect(groupWrite(group).seo).toEqual({ title: L('مجموعة الرياضيات'), description: L('وصف', 'text'), noindex: true });
    expect(groupProblems(group)).toEqual([]);
    expect(groupProblems({ ...group, seo: { ...group.seo, title: L('ع'.repeat(61)) } })).toEqual(['seo']);
    expect(teacherProblems({ slug: 'sara', displayName: L('سارة'), seo: { title: L(''), description: L('', 'x'.repeat(161)), noindex: false } })).toEqual(['seo']);
    expect(seoTooLong(undefined)).toBe(false);
    // an older API without `seo`: none sent but an empty one
    const { seo: _none, ...older } = group;
    expect(groupWrite(older as GroupPublicDto).seo).toEqual({ title: L(''), description: L(''), noindex: false });
  });
});

describe('«جاهزية محركات البحث»', () => {
  const readiness = (ok: (k: string) => boolean): CenterSeoReadiness => ({
    score: 50, checks: CENTER_SEO_CHECKS.map((key) => ({ key, ok: ok(key), ...(key === 'domain' ? { advice: true } : {}) })),
  });

  it('what to do first, then the advice, then what is done; every check has its place to fix (but «published»)', () => {
    const rows = seoRows(readiness((k) => ['description', 'logo'].includes(k)));
    expect(rows.slice(-2).map((r) => r.key)).toEqual(['description', 'logo']);
    expect(rows.find((r) => r.key === 'domain')).toBe(rows[rows.length - 3]);
    expect(seoRows(null)).toEqual([]);
    for (const key of CENTER_SEO_CHECKS) {
      const to = seoFixLink({ key });
      if (key === 'published') expect(to).toBeNull();
      else expect(to, key).toMatch(/^\/settings\/(website|center)/);
    }
    expect(seoFixLink({ key: 'pageDescriptions', pageId: 12 })).toBe('/settings/website/pages/12');
    expect(seoFixLink({ key: 'logo' })).toBe('/settings/center/identity');
    expect(seoFixLink({ key: 'domain' })).toBe('/settings/center/domain');
  });
});

describe('the previews\' origin and the browser images\' geometry', () => {
  it('the SEO previews show the site\'s canonical origin (the status URL), never the builder\'s host', () => {
    expect(centerSiteOrigin('https://alnour-center.example/')).toBe('https://alnour-center.example');
    expect(centerSiteOrigin('https://nour.ecms.tadreb.live')).toBe('https://nour.ecms.tadreb.live');
    expect(centerSiteOrigin(null)).toBe('');
    expect(centerSiteOrigin('not a url')).toBe('');
  });

  it('the logo sits whole and centred in its icon square; the thumbnail keeps the picture\'s shape', () => {
    expect(containSquare(512, 512, 128)).toEqual({ dx: 0, dy: 0, dw: 128, dh: 128 });
    expect(containSquare(600, 200, 180)).toEqual({ dx: 0, dy: 60, dw: 180, dh: 60 });
    expect(containSquare(100, 400, 256)).toEqual({ dx: 96, dy: 0, dw: 64, dh: 256 });
    expect(thumbHeight(1600, 1200)).toBe(240);
    expect(thumbHeight(900, 1200)).toBe(427);
    expect(needsThumb({ width: 1600, variants: [{ w: 640 }, { w: 1280 }] })).toBe(true);
    expect(needsThumb({ width: 1600, variants: [{ w: 320 }, { w: 640 }] })).toBe(false);
    expect(needsThumb({ width: 300, variants: [] })).toBe(false);
    expect(needsThumb({ width: 1600, variants: [{ w: 640 }], kind: 'video' })).toBe(false);
  });
});
