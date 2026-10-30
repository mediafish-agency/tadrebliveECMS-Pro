import { describe, expect, it, vi } from 'vitest';
import { DESKTOP_PRINT_PATH, desktopPrintsNatively, isDesktopShell } from '../../core/context/desktop-shell';
import { printPage } from './receipt-print';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
const win = (userAgent: string) => ({ navigator: { userAgent }, open: vi.fn(() => null), print: vi.fn() }) as unknown as Window & typeof globalThis;

describe('one print job takes one path', () => {
  it('a browser, and the app with silent printing off, call window.print()', () => {
    for (const ua of [CHROME, `${CHROME} ECMS-Pro-Desktop/0.3.0`]) {
      const w = win(ua);
      printPage(w, { document: true });
      expect(w.print).toHaveBeenCalledTimes(1);
      expect(w.open).not.toHaveBeenCalled();
    }
  });

  it('the app with silent printing on asks the shell, and never also calls window.print()', () => {
    const w = win(`${CHROME} ECMS-Pro-Desktop/0.3.0 np/1`);
    printPage(w, { document: true });
    expect(w.open).toHaveBeenCalledTimes(1);
    expect(w.open).toHaveBeenCalledWith(DESKTOP_PRINT_PATH, '_blank', 'noopener');
    expect(w.print).not.toHaveBeenCalled();
  });

  it('cards and labels always get the dialog, so they can never land on the receipt roll', () => {
    const w = win(`${CHROME} ECMS-Pro-Desktop/0.3.0 np/1`);
    printPage(w);
    expect(w.print).toHaveBeenCalledTimes(1);
    expect(w.open).not.toHaveBeenCalled();
  });

  it('the token counts only right after the shell\'s own name', () => {
    expect(desktopPrintsNatively({ navigator: { userAgent: `${CHROME} np/1` } })).toBe(false);
    expect(desktopPrintsNatively({ navigator: { userAgent: `${CHROME} ECMS-Pro-Desktop/0.3.0 np/2` } })).toBe(false);
    expect(desktopPrintsNatively({})).toBe(false);
    expect(desktopPrintsNatively(null)).toBe(false);
    expect(isDesktopShell({ navigator: { userAgent: `${CHROME} ECMS-Pro-Desktop/0.3.0` } })).toBe(true);
  });
});
