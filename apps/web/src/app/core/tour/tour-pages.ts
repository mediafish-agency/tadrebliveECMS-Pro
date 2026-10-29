/**
 * «الجولة الإرشادية» — which pages the automatic tours watch (TourService, eager: keep this file tiny and pure).
 * The staff shell's pages, the full-screen reception screen (/pos) and one page outside the shell that has a tour of its
 * own: the student cards (/print/cards, opened in a new tab from the student and group pages). Never the kiosk, the
 * portal, sign-in, the app's landing or the other print pages (receipts, quiz slips).
 */
import { autoTourDecision, type TourDef, type TourState } from '@ecms/shared';

const NO_TOURS = /^\/(?:kiosk|portal|print|login|app)(?:[/?#]|$)/;
/** outside the shell (no «؟», no side menu), yet toured: only the page's own tour starts there */
const OUTSIDE_SHELL = /^\/print\/cards(?:[?#]|$)/;

/** Whether a tour may start by itself on this address (the router's URL). */
export const tourWatches = (url: string): boolean => OUTSIDE_SHELL.test(url) || !NO_TOURS.test(url);

/** A toured page outside the staff shell (the student cards). */
export const outsideShell = (url: string): boolean => OUTSIDE_SHELL.test(url);

/**
 * The automatic start of one page view (tours.ts autoTourDecision) on a page inside the shell or not: the welcome tour
 * and the invitation need the shell (its «؟», its side menu), so outside it only the page's own tour may start.
 */
export function autoDecision(
  state: TourState,
  welcome: Pick<TourDef, 'id' | 'version' | 'reshow'> | null,
  page: Pick<TourDef, 'id' | 'version' | 'reshow' | 'auto' | 'kind'> | null,
  inShell: boolean,
): ReturnType<typeof autoTourDecision> {
  const d = autoTourDecision(state, inShell ? welcome : null, page);
  return d && (d.show === 'page' || inShell) ? d : null;
}
