import { describe, expect, it } from 'vitest';
import { DEFAULT_PORTAL_SETTINGS, PORTAL_SECTIONS, portalSectionsView } from '@ecms/shared';
import { PORTAL_TAB_ICONS, moneyParts, portalTabs, tabFromQuery } from './portal-tabs';

const view = (showMoney: boolean, off: string[] = []) =>
  portalSectionsView({ sections: Object.fromEntries(PORTAL_SECTIONS.map((s) => [s, !off.includes(s)])) as typeof DEFAULT_PORTAL_SETTINGS.sections, showMoney });

describe('the student page\'s tabs', () => {
  it('the center\'s defaults: the overview and the seven sections («كتبي» last), NO money tab (showMoney is off by default)', () => {
    const tabs = portalTabs(portalSectionsView(DEFAULT_PORTAL_SETTINGS));
    expect(tabs).toEqual(['overview', 'attendance', 'marks', 'results', 'exams', 'schedule', 'lms', 'books']);
    expect(tabs).not.toContain('money');
    expect(moneyParts(portalSectionsView(DEFAULT_PORTAL_SETTINGS))).toEqual({ balance: false, receipts: false });
  });

  it('«المستحقات والإيصالات» only when the API says money is shown, last', () => {
    expect(portalTabs(view(true)).at(-1)).toBe('money');
    expect(moneyParts(view(true))).toEqual({ balance: true, receipts: true });
    // one of the two is enough for the tab (the tab then draws that part only)
    expect(portalTabs({ ...view(false), receipts: true })).toContain('money');
    expect(moneyParts({ ...view(false), receipts: true })).toEqual({ balance: false, receipts: true });
  });

  it('A7 as built: money off = no `balance` / `receipts` keys at all → no money tab', () => {
    const { balance: _b, receipts: _r, ...noMoney } = view(true);
    expect(portalTabs(noMoney as never)).not.toContain('money');
    expect(moneyParts(noMoney as never)).toEqual({ balance: false, receipts: false });
  });

  it('a section the center switched off has no tab; no sections → the overview alone', () => {
    expect(portalTabs(view(false, ['marks', 'lms']))).toEqual(['overview', 'attendance', 'results', 'exams', 'schedule', 'books']);
    expect(portalTabs(view(false, ['books']))).not.toContain('books');
    expect(portalTabs(null)).toEqual(['overview']);
  });

  it('«التعلّم» (Phase 9) only while the learner area is open: after the sections, before the money tab', () => {
    expect(portalTabs(view(false))).not.toContain('learning');
    expect(portalTabs(view(false), true)).toEqual(['overview', ...PORTAL_SECTIONS, 'learning']);
    expect(portalTabs(view(true), true).slice(-2)).toEqual(['learning', 'money']);
    // no sections (the overview failed) → no tab either
    expect(portalTabs(null, true)).toEqual(['overview']);
    expect(tabFromQuery('learning', portalTabs(view(false)))).toBe('overview');
  });

  it('the address picks a tab the student has, else the overview', () => {
    const tabs = portalTabs(view(false));
    expect(tabFromQuery('exams', tabs)).toBe('exams');
    expect(tabFromQuery('money', tabs)).toBe('overview');
    expect(tabFromQuery(undefined, tabs)).toBe('overview');
    expect(Object.keys(PORTAL_TAB_ICONS).sort()).toEqual(['overview', ...PORTAL_SECTIONS, 'learning', 'money'].sort());
  });
});
