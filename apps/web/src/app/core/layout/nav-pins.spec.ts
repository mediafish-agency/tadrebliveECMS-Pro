import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { NOTIF_LIMITS } from '@ecms/shared';
import { buildPin, normalizePinUrl, pinId } from './nav-pins';

describe('side-menu Favorites (pins)', () => {
  it('a pin keeps the path and the query (list filters), never the fragment or a list page number', () => {
    expect(normalizePinUrl('/m/student?q=W10&o=-createdAt&p=3&ps=40#top')).toBe('/m/student?q=W10&o=-createdAt&ps=40');
    expect(normalizePinUrl('/m/student?p=2')).toBe('/m/student');
    expect(normalizePinUrl('/attendance?date=2026-10-05&p=2')).toBe('/attendance?date=2026-10-05&p=2');
    expect(normalizePinUrl('/settings/center/whatsapp')).toBe('/settings/center/whatsapp');
  });

  it('the same list filters are the same pin, whatever key order the list wrote its `q` in', () => {
    const q = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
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

  it('keeps within the API limits: label length, icon name, URL length', () => {
    const long = buildPin({ url: '/reminders', label: 'ا'.repeat(NOTIF_LIMITS.pinLabelMax + 10), icon: '@tui.bell' }, 'message-circle');
    expect(long).not.toBe('too_long');
    if (long === 'too_long') return;
    expect(long.label).toHaveLength(NOTIF_LIMITS.pinLabelMax);
    expect(long.icon).toBe('message-circle'); // a prefixed / invalid icon name falls back
    expect(buildPin({ url: '/reminders', label: '   ' }, 'file')).toMatchObject({ label: '/reminders' });
    expect(buildPin({ url: '/m/student?q=' + 'a'.repeat(NOTIF_LIMITS.pinUrlMax), label: 'x' }, 'file')).toBe('too_long');
  });
});
