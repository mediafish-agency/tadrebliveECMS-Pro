import '@angular/compiler'; // pages.page imports Angular components (JIT for the partially compiled packages)
import { describe, expect, it } from 'vitest';
import { DEFAULT_CENTER_SITE_SETTINGS, type CenterSitePageListItem, type CenterSiteSettingsDto, type GroupPublicDto, type TeacherProfileDto } from '@ecms/shared';
import { canonicalCandidates } from './canonical-domain';
import { inquiryWhatsapp, prefillDefaults, studentDefaultsFrom } from './inquiry-model';
import { missingFixedKinds, sortCenterPages } from './pages.page';
import { feeShown, groupProblems, groupPublished, groupWrite, seatsShown, teacherPhotoShown, teacherProblems, teacherWrite } from './profile-model';
import { coordsOf, langsWith, mapFrom, parsePhones, settingsForm, settingsPatch, settingsProblems } from './settings-model';
import { formatBytes } from './website-format';
import { siteState } from './website-ui';

const L = (ar: string, en = '') => ({ ar, en });
const SETTINGS = { ...DEFAULT_CENTER_SITE_SETTINGS, draftRev: 2, updatedAt: '' } as CenterSiteSettingsDto;

describe('settings form', () => {
  it('sends only what changed; English on = [ar, en]', () => {
    const f = settingsForm(SETTINGS);
    expect(settingsPatch(f, SETTINGS)).toEqual({});
    f.showFees = true;
    f.langs = langsWith(true);
    f.notFoundText = L('غير موجودة', 'Not found');
    expect(settingsPatch(f, SETTINGS)).toEqual({ showFees: true, langs: ['ar', 'en'], notFoundText: L('غير موجودة', 'Not found') });
    expect(langsWith(false)).toEqual(['ar']);
  });

  it('refuses a bad e-mail, a non-https link and an empty Arabic 404 / 503 text', () => {
    const f = settingsForm(SETTINGS);
    expect(settingsProblems(f)).toEqual([]);
    f.contact = { ...f.contact, email: 'not-an-email', map: { lat: 0, lng: 0, url: 'http://maps.google.com/x' }, phones: ['01012345678', 'abc'] };
    f.social = { ...f.social, facebook: 'facebook.com/x' };
    f.unavailableText = L('', 'Down');
    expect(settingsProblems(f).sort()).toEqual(['email', 'map', 'phones', 'social.facebook', 'unavailableText']);
  });

  it('phones split on commas (Arabic too); a Google Maps link gives its coordinates', () => {
    expect(parsePhones('01012345678، 0223456789 ,\n')).toEqual(['01012345678', '0223456789']);
    expect(coordsOf('https://www.google.com/maps/place/x/@30.0444,31.2357,17z')).toEqual({ lat: 30.0444, lng: 31.2357 });
    expect(coordsOf('https://maps.google.com/?q=29.97,31.13')).toEqual({ lat: 29.97, lng: 31.13 });
    expect(coordsOf('https://maps.app.goo.gl/abc')).toBeNull();
    expect(mapFrom('https://maps.app.goo.gl/abc', { lat: 30, lng: 31, url: null })).toEqual({ lat: 30, lng: 31, url: 'https://maps.app.goo.gl/abc' });
    expect(mapFrom('  ', { lat: 30, lng: 31, url: 'x' })).toBeNull();
  });
});

describe('teachers and groups on the site', () => {
  const teacher: TeacherProfileDto = {
    teacherId: 4, visible: true, slug: ' ahmed-sami ', displayName: L(' أ. أحمد سامي '), headline: L(''), bio: L(''), photoMediaId: null, photoConsent: true,
    photoConsentAt: null, photoConsentBy: null, qualifications: [L(' بكالوريوس العلوم '), L(' ', ' ')], yearsExperience: 120, sort: 0, updatedAt: null,
  };
  it('a profile needs an address and a public name; the write is trimmed, the photo consent needs a photo', () => {
    expect(teacherProblems(teacher)).toEqual(['slug']);
    expect(teacherProblems({ slug: 'ahmed', displayName: L('') })).toEqual(['displayName']);
    const w = teacherWrite(teacher);
    expect(w).toMatchObject({ slug: 'ahmed-sami', displayName: L('أ. أحمد سامي'), photoConsent: false, qualifications: [L('بكالوريوس العلوم')], yearsExperience: 80 });
    expect(w).not.toHaveProperty('phone');
    expect(teacherPhotoShown({ photoMediaId: 3, photoConsent: true })).toBe(true);
    expect(teacherPhotoShown({ photoMediaId: 3, photoConsent: false })).toBe(false);
  });

  const group: GroupPublicDto = { groupId: 9, visible: false, slug: 'math-sec3', title: L('رياضيات'), description: L(''), coverMediaId: null, showFee: null, sort: 0, updatedAt: null };
  it('fees hidden by default, per group override; auto-publish covers active groups; seats only as a bucket', () => {
    expect(groupProblems(group)).toEqual([]);
    // SEO-B: the course page's own SEO goes with it (empty: none)
    expect(groupWrite(group)).toEqual({
      visible: false, slug: 'math-sec3', title: L('رياضيات'), description: L(''), coverMediaId: null, showFee: null, sort: 0, seo: { title: L(''), description: L(''), noindex: false },
    });
    expect(feeShown(group, SETTINGS)).toBe(false);
    expect(feeShown({ showFee: true }, SETTINGS)).toBe(true);
    expect(feeShown({ showFee: false }, { showFees: true })).toBe(false);
    expect(groupPublished(group, true, SETTINGS)).toBe(false);
    expect(groupPublished(group, true, { autoPublishGroups: true })).toBe(true);
    expect(groupPublished(group, false, { autoPublishGroups: true })).toBe(false);
    expect(seatsShown(28, 30, SETTINGS)).toMatchObject({ bucket: 'limited' });
    expect(seatsShown(30, 30, SETTINGS)?.label.ar).toBe('مكتمل');
    expect(seatsShown(30, 30, { showSeats: false })).toBeNull();
  });
});

describe('«تسجيل طالب جديد بهذه البيانات»', () => {
  it('A5\'s prefill is used as it is, empty values left out', () => {
    expect(prefillDefaults({ values: { nameAr: 'سارة', phone: '+201012345678', guardianName: null, guardianPhone: null, gradeId: 3, source: 'other', notes: 'رقم 5' } }))
      .toEqual({ nameAr: 'سارة', phone: '+201012345678', gradeId: 3, source: 'other', notes: 'رقم 5' });
  });

  it('without a prefill: the record\'s own values; one number is the guardian\'s when only a guardian is named', () => {
    const rec = { id: 5, studentName: ' سارة محمد ', guardianName: 'محمد علي', phoneE164: '+201012345678', guardianPhoneE164: null, gradeId: { id: 3, display: 'الثالث الثانوي' }, message: 'أريد مجموعة السبت' };
    expect(studentDefaultsFrom(rec, 'من طلب رقم 5')).toEqual({
      nameAr: 'سارة محمد', guardianName: 'محمد علي', guardianPhone: '+201012345678', gradeId: { id: 3, display: 'الثالث الثانوي' }, notes: 'من طلب رقم 5\nأريد مجموعة السبت',
    });
    expect(studentDefaultsFrom({ studentName: 'علي', phoneE164: '+201011112222', guardianPhoneE164: '+201033334444' })).toEqual({
      nameAr: 'علي', phone: '+201011112222', guardianPhone: '+201033334444',
    });
    expect(inquiryWhatsapp('+201012345678')).toBe('https://wa.me/201012345678');
    expect(inquiryWhatsapp(null)).toBeNull();
  });
});

describe('pages list, state, sizes, canonical candidates', () => {
  const item = (id: number, kind: CenterSitePageListItem['kind'], slug = '', status: CenterSitePageListItem['status'] = 'draft') => ({ id, kind, slug, status }) as CenterSitePageListItem;
  it('fixed pages in the site\'s order, then custom pages by address; the fixed pages still missing', () => {
    const list = [item(1, 'custom', 'zeta'), item(2, 'about'), item(3, 'home'), item(4, 'custom', 'alpha'), item(5, 'contact', '', 'archived')];
    expect(sortCenterPages(list).map((p) => p.id)).toEqual([3, 2, 5, 4, 1]);
    expect(missingFixedKinds(list)).toEqual(['courses', 'teachers', 'schedule', 'contact', 'register', 'gallery', 'results', 'news']);
  });

  it('the site state the overview shows', () => {
    expect(siteState(null)).toBe('off');
    expect(siteState({ enabled: true, published: false })).toBe('unpublished');
    expect(siteState({ enabled: true, published: true })).toBe('live');
    expect(siteState({ enabled: false, published: true })).toBe('stopped');
  });

  it('sizes for people, left to right in Arabic', () => {
    expect(formatBytes(300 * 1024 * 1024, 'en')).toBe('300 MB');
    expect(formatBytes(1.5 * 1024 * 1024, 'en')).toBe('1.5 MB');
    expect(formatBytes(2048, 'en')).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024, 'ar')).toContain('ميجابايت');
  });

  it('only verified custom domains may become the site\'s main address', () => {
    const d = (id: number, kind: 'custom' | 'subdomain', verifiedAt: string | null) => ({ id, domain: `d${id}.com`, kind, isPrimary: kind === 'subdomain', verifiedAt });
    expect(canonicalCandidates([d(1, 'subdomain', 'x'), d(2, 'custom', null), d(3, 'custom', '2026-10-01')]).map((x) => x.id)).toEqual([3]);
  });
});
