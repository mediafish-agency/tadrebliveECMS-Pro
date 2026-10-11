import { describe, expect, it } from 'vitest';
import { emptyCenterPageDoc, newCenterSection, stampGuardianConsents, type AnyPageDoc, type CenterPageDoc, type CenterSection } from '@ecms/shared';
import { adoptCenterDraft, adoptConsentStamps, centerConsentIssues } from './consent';

const L = (ar: string, en = '') => ({ ar, en });
const doc = (...sections: CenterSection[]): CenterPageDoc => ({ ...emptyCenterPageDoc(), sections });

function achievements(id: string, items: Record<string, unknown>[]): CenterSection {
  const s = newCenterSection('achievements', id) as CenterSection;
  const blank = { title: L('الأول على المحافظة'), text: L(''), studentName: L(''), year: '', photo: null, guardianConsent: false, consentStamp: null };
  return { ...s, data: { ...(s.data as object), items: items.map((x) => ({ ...blank, ...x })) } } as CenterSection;
}

describe('the guardian\'s consent «تم الحصول على موافقة ولي الأمر على النشر»', () => {
  it('an achievement naming a student, a student\'s testimonial and a gallery showing students need it before publishing', () => {
    const ach = achievements('ach001', [{ studentName: L('سارة محمد') }, {}]);
    expect(centerConsentIssues(ach)).toEqual([{ sectionId: 'ach001', path: 'items.0.guardianConsent', lang: null, code: 'consent_missing' }]);

    const t = newCenterSection('testimonials', 'tes001') as CenterSection;
    const quote = { quote: L('رائع'), name: L('أحمد'), role: L(''), photo: null, guardianConsent: false, consentStamp: null };
    const tes = { ...t, data: { ...(t.data as object), items: [{ ...quote, who: 'student' }, { ...quote, who: 'guardian' }] } } as CenterSection;
    expect(centerConsentIssues(tes).map((i) => i.path)).toEqual(['items.0.guardianConsent']);

    const g = newCenterSection('gallery', 'gal001') as CenterSection;
    const gal = { ...g, data: { ...(g.data as object), images: [{ media: { mediaId: 3 }, caption: L('') }], showsStudents: true } } as CenterSection;
    expect(centerConsentIssues(gal).map((i) => i.path)).toEqual(['guardianConsent']);

    expect(centerConsentIssues(newCenterSection('hero', 'her001') as CenterSection)).toEqual([]);
  });

  it('the toggle alone is not enough: the server\'s stamp makes it given (the builder never writes a stamp)', () => {
    const on = achievements('ach001', [{ studentName: L('سارة محمد'), guardianConsent: true }]);
    expect(centerConsentIssues(on)).toHaveLength(1);
    const stamped = stampGuardianConsents(doc(on), null, 7, '2026-10-11T10:00:00Z');
    expect(centerConsentIssues(stamped.sections[0]!)).toEqual([]);
  });

  it('after a save: a clean doc is replaced by the server\'s stamped draft as a whole', () => {
    const mine = doc(achievements('ach001', [{ studentName: L('سارة'), guardianConsent: true }]));
    const server = stampGuardianConsents(mine, null, 7, '2026-10-11T10:00:00Z');
    expect(adoptCenterDraft(mine as AnyPageDoc, server as AnyPageDoc, true)).toBe(server);
    expect(adoptCenterDraft(server as AnyPageDoc, structuredClone(server) as AnyPageDoc, true)).toBeNull();
  });

  it('with edits made meanwhile only the stamps are taken, and only where the toggle is still on', () => {
    const sent = doc(achievements('ach001', [{ studentName: L('سارة'), guardianConsent: true }, { studentName: L('علي'), guardianConsent: true }]));
    const server = stampGuardianConsents(sent, null, 7, '2026-10-11T10:00:00Z');
    // meanwhile: the first item's title typed, the second switched off
    const mine = structuredClone(sent);
    const items = (mine.sections[0]!.data as { items: Record<string, unknown>[] }).items;
    items[0]!['title'] = L('الأولى على الجمهورية');
    items[1]!['guardianConsent'] = false;
    const out = adoptCenterDraft(mine as AnyPageDoc, server as AnyPageDoc, false)!;
    const got = (out.sections[0]!.data as { items: Record<string, unknown>[] }).items;
    expect(got[0]).toMatchObject({ title: L('الأولى على الجمهورية'), consentStamp: { at: '2026-10-11T10:00:00Z', by: 7 } });
    expect(got[1]).toMatchObject({ guardianConsent: false, consentStamp: null });
    // nothing new to take: null
    expect(adoptConsentStamps(out, server as AnyPageDoc)).toBeNull();
  });
});
