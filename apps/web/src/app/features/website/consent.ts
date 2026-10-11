/**
 * The guardian's consent in the builder (docs/SAAS-DESIGN.md §6, CONTRACTS «Phase 3 — step 0»): an achievement that
 * names a student or shows a photo, a testimonial by a student or with a photo, and a gallery marked «تظهر فيها صور
 * طلاب» need «تم الحصول على موافقة ولي الأمر على النشر» — the inspector's toggle — and the SERVER's stamp (who confirmed
 * it, when). The builder never writes a stamp: it shows the problems before publishing (consentIssues, code
 * `consent_missing`) and takes the stamps the server answers a draft save with into the doc on screen. Pure.
 */
import {
  CONSENT_BLOCK_TYPES, consentIssues,
  type AnyPageDoc, type AnySection, type CenterBlockType, type CenterSection, type ConsentStamp,
} from '@ecms/shared';
import type { EditorPublishIssue } from '../../shared/site-editor/editor-api';

const isConsentBlock = (type: string): boolean => (CONSENT_BLOCK_TYPES as readonly string[]).includes(type as CenterBlockType);

/** The section's consent problems as publish issues (path `items.<i>.guardianConsent` or `guardianConsent`). */
export function centerConsentIssues(section: AnySection): EditorPublishIssue[] {
  if (!isConsentBlock(section.type)) return [];
  return consentIssues(section as CenterSection).map((path) => ({ sectionId: section.id, path, lang: null, code: 'consent_missing' }));
}

interface Holder {
  guardianConsent?: boolean;
  consentStamp?: ConsentStamp | null;
}

const sameStamp = (a: ConsentStamp | null | undefined, b: ConsentStamp | null | undefined): boolean =>
  (!a && !b) || (!!a && !!b && a.at === b.at && a.by === b.by);

/** The server's stamp for a holder that is switched on here and there, when it differs from the one shown. */
function stampFrom(mine: Holder, theirs: Holder | undefined): ConsentStamp | null {
  if (!mine.guardianConsent || !theirs?.guardianConsent || !theirs.consentStamp) return null;
  return sameStamp(mine.consentStamp, theirs.consentStamp) ? null : theirs.consentStamp;
}

const sameDoc = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The center editor's take of a saved draft (A5 answers every save with the stored, server-stamped draft):
 *  - `clean` (nothing changed on screen since the save was sent): the server's draft replaces the doc on screen;
 *  - otherwise only the stamps, where the toggle is on in both (by section id, then item position), so nothing typed or
 *    switched off meanwhile is lost.
 * null = no change.
 */
export function adoptCenterDraft(mine: AnyPageDoc, server: AnyPageDoc, clean: boolean): AnyPageDoc | null {
  if (clean) return sameDoc(mine, server) ? null : server;
  return adoptConsentStamps(mine, server);
}

/** The doc on screen with the stamps the server stored on save; null = no change. */
export function adoptConsentStamps(mine: AnyPageDoc, server: AnyPageDoc): AnyPageDoc | null {
  const theirs = new Map(server.sections.map((s) => [s.id, s] as const));
  let changed = false;
  const sections = mine.sections.map((s) => {
    const t = theirs.get(s.id);
    if (!isConsentBlock(s.type) || t?.type !== s.type) return s;
    const d = s.data as Holder & { items?: Holder[] };
    const td = t.data as Holder & { items?: Holder[] };
    if (s.type === 'gallery') {
      const st = stampFrom(d, td);
      if (!st) return s;
      changed = true;
      return { ...s, data: { ...d, consentStamp: st } };
    }
    let itemsChanged = false;
    const items = (d.items ?? []).map((it, i) => {
      const st = stampFrom(it, td.items?.[i]);
      if (!st) return it;
      itemsChanged = true;
      return { ...it, consentStamp: st };
    });
    if (!itemsChanged) return s;
    changed = true;
    return { ...s, data: { ...d, items } };
  });
  return changed ? { ...mine, sections } : null;
}
