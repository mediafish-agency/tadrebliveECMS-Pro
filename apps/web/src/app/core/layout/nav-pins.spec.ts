import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { DEFAULT_USER_SETTINGS, NOTIF_LIMITS, mergeUserSettings, type NavPin, type UserSettings, type UserSettingsPatch } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { Toast } from '../feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { NavPins, buildPin, listPinLabel, normalizePinUrl, pinId, truncateLabel } from './nav-pins';

const q = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
/** the same facets written with two key orders (the list re-encodes `q` with its own) */
const FACETS_A = q([{ kind: 'filter', group: 'status', items: [{ key: 'active' }] }, { kind: 'text', values: ['أحمد'] }]);
const FACETS_B = q([{ group: 'status', items: [{ key: 'active' }], kind: 'filter' }, { values: ['أحمد'], kind: 'text' }]);

/** NavPins over a fake UserPrefs (records each save). */
function pinsHarness(pins: NavPin[] = []) {
  const settings = signal<UserSettings>({ ...DEFAULT_USER_SETTINGS, nav: { open: {}, pins } });
  const saves: UserSettingsPatch[] = [];
  const prefs = {
    settings,
    save: vi.fn(async (patch: UserSettingsPatch) => {
      saves.push(patch);
      settings.set(mergeUserSettings(settings(), patch));
    }),
  };
  const injector = Injector.create({
    providers: [
      { provide: UserPrefs, useValue: prefs },
      { provide: AppContext, useValue: { isPlatform: () => false } },
      { provide: Toast, useValue: { error: vi.fn() } },
      { provide: I18nService, useValue: { t: (k: string) => k } },
    ],
  });
  return { navPins: runInInjectionContext(injector, () => new NavPins()), settings, saves };
}

describe('side-menu Favorites (pins)', () => {
  it('a pin keeps the path and the query (list filters), never the fragment or a list page number', () => {
    expect(normalizePinUrl('/m/student?q=W10&o=-createdAt&p=3&ps=40#top')).toBe('/m/student?q=W10&o=-createdAt&ps=40');
    expect(normalizePinUrl('/m/student?p=2')).toBe('/m/student');
    expect(normalizePinUrl('/attendance?date=2026-10-05&p=2')).toBe('/attendance?date=2026-10-05&p=2');
    expect(normalizePinUrl('/settings/center/whatsapp')).toBe('/settings/center/whatsapp');
  });

  it('the same list filters are the same pin, whatever key order the list wrote its `q` in', () => {
    const a = q([{ kind: 'field', field: 'nameAr', values: [{ op: 'ilike', value: 'أحمد', label: 'أحمد' }] }]);
    const b = q([{ field: 'nameAr', kind: 'field', values: [{ value: 'أحمد', label: 'أحمد', op: 'ilike' }] }]);
    expect(a).not.toBe(b);
    expect(normalizePinUrl(`/m/student?q=${a}`)).toBe(normalizePinUrl(`/m/student?q=${b}&p=4`));
    expect(normalizePinUrl('/m/student?q=not-json')).toBe('/m/student?q=not-json');
  });

  it('ids are short, stable and differ per URL', () => {
    const a = pinId('/m/student?q=abc');
    expect(a).toMatch(/^p[0-9a-z]{1,7}$/);
    expect(pinId('/m/student?q=abc')).toBe(a);
    expect(pinId('/m/student?q=abd')).not.toBe(a);
  });

  it('builds a filter pin for a filtered list, a page pin otherwise', () => {
    expect(buildPin({ url: '/m/student?q=W10&p=2', label: '  طلاب الصف الأول  ', icon: 'graduation-cap' }, 'file')).toEqual({
      id: pinId('/m/student?q=W10'), url: '/m/student?q=W10', label: 'طلاب الصف الأول', icon: 'graduation-cap', kind: 'filter',
    });
    expect(buildPin({ url: '/m/student', label: 'الطلاب' }, 'graduation-cap')).toMatchObject({ kind: 'page', icon: 'graduation-cap' });
    expect(buildPin({ url: '/m/student/12?q=x', label: 'أحمد' }, 'file')).toMatchObject({ kind: 'page' });
  });

  it('a filtered list without a saved-filter name: the list title and its facet chips', () => {
    expect(listPinLabel('الطلاب', [], 'ar')).toBe('الطلاب');
    expect(listPinLabel('الطلاب', ['مستمر'], 'ar')).toBe('الطلاب · مستمر');
    expect(listPinLabel('الطلاب', ['مستمر', ' الصف الثالث الثانوي ', ''], 'ar')).toBe('الطلاب · مستمر، الصف الثالث الثانوي');
    expect(listPinLabel('Students', ['Active', 'Grade 12'], 'en')).toBe('Students · Active, Grade 12');
    // the plain list and a filtered one read differently
    expect(listPinLabel('الطلاب', ['مستمر'], 'ar')).not.toBe(listPinLabel('الطلاب', ['مستمر', 'أحمد'], 'ar'));
  });

  it('a label over the pin limit is cut with «…»', () => {
    const max = NOTIF_LIMITS.pinLabelMax;
    expect(truncateLabel('الطلاب · مستمر')).toBe('الطلاب · مستمر');
    const cut = truncateLabel('الطلاب · ' + 'الصف الثالث الثانوي، '.repeat(5));
    expect(cut).toHaveLength(max);
    expect(cut.endsWith('…')).toBe(true);
    expect(truncateLabel('x'.repeat(max))).toBe('x'.repeat(max));
    expect(truncateLabel('ab   cdef', 5)).toBe('ab…'); // no space before the «…»
  });

  it('keeps within the API limits: label length, icon name, URL length', () => {
    const long = buildPin({ url: '/reminders', label: 'ا'.repeat(NOTIF_LIMITS.pinLabelMax + 10), icon: '@tui.bell' }, 'message-circle');
    expect(long).not.toBe('too_long');
    if (long === 'too_long') return;
    expect(long.label).toHaveLength(NOTIF_LIMITS.pinLabelMax);
    expect(long.label.endsWith('…')).toBe(true);
    expect(long.icon).toBe('message-circle'); // a prefixed / invalid icon name falls back
    expect(buildPin({ url: '/reminders', label: '   ' }, 'file')).toMatchObject({ label: '/reminders' });
    expect(buildPin({ url: '/m/student?q=' + 'a'.repeat(NOTIF_LIMITS.pinUrlMax), label: 'x' }, 'file')).toBe('too_long');
  });
});

describe('NavPins: one pin per page', () => {
  it('the same canonical URL is never pinned twice; the toggle reads it as pinned', async () => {
    const { navPins, saves } = pinsHarness();
    expect(await navPins.pin({ url: `/m/student?q=${FACETS_A}`, label: 'الطلاب · مستمر، أحمد' })).toBe(true);
    expect(navPins.isPinned(`/m/student?q=${FACETS_B}`)).toBe(true);
    expect(await navPins.pin({ url: `/m/student?q=${FACETS_B}&p=3`, label: 'نسخة' })).toBe(true);
    expect(navPins.pins()).toHaveLength(1);
    expect(saves).toHaveLength(1);
    expect(saves[0]!.nav!.pins![0]).toMatchObject({ label: 'الطلاب · مستمر، أحمد', icon: 'graduation-cap', kind: 'filter' });
  });

  it('the plain list and a filtered list are two pins', async () => {
    const { navPins } = pinsHarness();
    await navPins.pin({ url: `/m/student?q=${q([{ kind: 'filter', group: 'status', items: [{ key: 'active' }] }])}`, label: 'الطلاب · مستمر' });
    await navPins.pin({ url: `/m/student?q=${FACETS_A}`, label: 'الطلاب · مستمر، أحمد' });
    expect(navPins.pins().map((p) => p.label)).toEqual(['الطلاب · مستمر', 'الطلاب · مستمر، أحمد']);
  });

  it('older duplicates (saved before `q` was canonical) show once and are unpinned together', async () => {
    const old = (url: string, id: string): NavPin => ({ id, url, label: 'الطلاب', icon: 'graduation-cap', kind: 'filter' });
    const { navPins, saves } = pinsHarness([old(`/m/student?q=${FACETS_A}`, 'p1'), old('/reminders', 'p2'), old(`/m/student?q=${FACETS_B}`, 'p3')]);
    expect(navPins.pins().map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(await navPins.toggle({ url: `/m/student?q=${FACETS_B}`, label: 'x' })).toBe(false);
    expect(saves.at(-1)!.nav!.pins!.map((p) => p.id)).toEqual(['p2']);
    expect(navPins.isPinned(`/m/student?q=${FACETS_A}`)).toBe(false);
  });

  it('the limit counts pages, not stored duplicates', async () => {
    const full = Array.from({ length: NOTIF_LIMITS.pinsMax }, (_, i): NavPin => ({ id: `p${i}`, url: `/m/x${i}`, label: `x${i}`, icon: 'file', kind: 'page' }));
    const { navPins, saves } = pinsHarness(full);
    expect(await navPins.pin({ url: '/m/student', label: 'الطلاب' })).toBe(false);
    expect(saves).toEqual([]);
    await navPins.unpin('p0');
    expect(await navPins.pin({ url: '/m/student', label: 'الطلاب' })).toBe(true);
    expect(navPins.pins()).toHaveLength(NOTIF_LIMITS.pinsMax);
  });
});
