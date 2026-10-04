import { DOCUMENT, InjectionToken, inject } from '@angular/core';

/**
 * True inside the ECMS Pro desktop app (apps/desktop, Tauri 2). Tauri injects `__TAURI_INTERNALS__` into every page
 * it loads (`__TAURI__` too when `withGlobalTauri` is on); a "Tauri" or "ECMS-Pro-Desktop" user agent also counts.
 * Used to hide «حمّل تطبيق الكمبيوتر» links from people who already run the app.
 */
export function isDesktopShell(win: { navigator?: { userAgent?: string } } | null | undefined): boolean {
  if (!win) return false;
  if ('__TAURI__' in win || '__TAURI_INTERNALS__' in win) return true;
  return /\bTauri\b|ECMS-Pro-Desktop/i.test(win.navigator?.userAgent ?? '');
}

export const IS_DESKTOP_APP = new InjectionToken<boolean>('IS_DESKTOP_APP', {
  providedIn: 'root',
  factory: () => isDesktopShell(inject(DOCUMENT).defaultView),
});
