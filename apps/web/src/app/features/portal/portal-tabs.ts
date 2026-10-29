import { PORTAL_SECTIONS, type PortalSection, type PortalSectionsView } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). The student page's tabs: «نظرة عامة» always, then each section the center shows (PORTAL_SECTIONS
 * order), then «المستحقات والإيصالات» ONLY when the API says money is shown (`sections.balance` / `receipts`, the
 * center's «إظهار المستحقات والإيصالات», off by default) — no money tab, no money request otherwise. Phase 9 (L-W3):
 * «التعلّم» (the student's courses and quiz results) after the sections while the center's learner area is open
 * (BootResponse.learning.app) — no tab, no request otherwise.
 */
export type PortalTabKey = 'overview' | PortalSection | 'learning' | 'money';

export const PORTAL_TAB_ICONS: Readonly<Record<PortalTabKey, string>> = {
  overview: '@tui.layout-dashboard',
  attendance: '@tui.clipboard-check',
  marks: '@tui.notebook-pen',
  exams: '@tui.file-pen-line',
  results: '@tui.chart-no-axes-column',
  schedule: '@tui.calendar-days',
  lms: '@tui.monitor-play',
  books: '@tui.book-marked',
  learning: '@tui.book-open-check',
  money: '@tui.receipt-text',
};

/** The tabs of a student for the center's sections (null sections → only the overview); `learning`: the area is open. */
export function portalTabs(sections: PortalSectionsView | null | undefined, learning = false): PortalTabKey[] {
  if (!sections) return ['overview'];
  const tabs: PortalTabKey[] = ['overview', ...PORTAL_SECTIONS.filter((s) => sections[s] === true)];
  if (learning) tabs.push('learning');
  if (sections.balance === true || sections.receipts === true) tabs.push('money');
  return tabs;
}

/** A tab key from the address (`?tab=`): one of `tabs`, else the first. */
export function tabFromQuery(value: string | null | undefined, tabs: readonly PortalTabKey[]): PortalTabKey {
  return tabs.find((t) => t === value) ?? tabs[0] ?? 'overview';
}

/** The money tab's parts: the balance and / or the receipts, as the sections say. */
export function moneyParts(sections: PortalSectionsView | null | undefined): { balance: boolean; receipts: boolean } {
  return { balance: sections?.balance === true, receipts: sections?.receipts === true };
}
