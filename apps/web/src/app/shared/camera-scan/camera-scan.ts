/**
 * «مسح بالكاميرا»: read a student card's QR / Code 128 or a book's EAN / UPC / Code 128 label with the device's camera
 * (phone, tablet, laptop). This file is all a page imports: the scanner dialog, its controller and the ZXing decoder are
 * lazy chunks loaded on the first tap (nothing in the initial bundle).
 *   if (cameraScanAvailable(doc.defaultView)) … await scanWithCamera(dialogs, { label, injector }) → the text, or null
 * The dialog is a Taiga dialog in full-screen size: Taiga renders it inside tui-root, which is the element the reception
 * screen puts in full screen (features/pos/auto-fullscreen.ts), so it shows in full screen too. Esc and «إلغاء» resolve
 * null. The texts are the `pos` scope's `camera.*` (the dialog loads that scope itself).
 */
import type { DestroyRef, Injector } from '@angular/core';
import type { EcmsDialogs } from '../../core/ui/dialogs';

/** The browser can be asked for a camera (getUserMedia exists: a secure page in a current browser). */
export function cameraScanAvailable(win: { navigator?: { mediaDevices?: { getUserMedia?: unknown } } } | null | undefined): boolean {
  return typeof win?.navigator?.mediaDevices?.getUserMedia === 'function';
}

/** The pointer is a finger (a phone or tablet): the on-screen keyboard would cover the page if a text box got the focus. */
export function coarsePointer(win: { matchMedia?: (q: string) => { matches: boolean } } | null | undefined): boolean {
  try {
    return !!win?.matchMedia?.('(pointer: coarse)').matches && !win.matchMedia('(any-pointer: fine)').matches;
  } catch {
    return false;
  }
}

export interface CameraScanOptions {
  /** the dialog's accessible name (already translated) */
  label: string;
  /** the caller's injector (its providers) */
  injector?: Injector;
  /** closes the scanner (null) when this is destroyed: the page that opened it */
  destroyRef?: DestroyRef;
}

/** The scanner's element (the dialog's content), while it is in the page. */
export const CAMERA_SCAN_SELECTOR = 'ecms-camera-scan';

/**
 * Resolves once the scanner has left the page (the dialog's closing animation done, its focus trap gone — the trap
 * would pull any focus set earlier back into the dialog, then hand it to the button that opened it). At most `maxMs`.
 */
export function cameraScanClosed(doc: Pick<Document, 'querySelector'>, maxMs = 2000): Promise<void> {
  const until = Date.now() + maxMs;
  return new Promise((resolve) => {
    const check = () => {
      if (!doc.querySelector(CAMERA_SCAN_SELECTOR) || Date.now() > until) setTimeout(resolve, 0);
      else setTimeout(check, 40);
    };
    check();
  });
}

/** Opens the camera scanner; resolves with the code read, or null (cancelled, Esc, no camera). Throws only when its chunk cannot load. */
export async function scanWithCamera(dialogs: EcmsDialogs, opts: CameraScanOptions): Promise<string | null> {
  const { CameraScanDialog } = await import('./camera-scan.dialog');
  return dialogs.open<string, undefined>(CameraScanDialog, {
    label: opts.label, size: 'fullscreen', closable: false, injector: opts.injector, destroyRef: opts.destroyRef,
  });
}
