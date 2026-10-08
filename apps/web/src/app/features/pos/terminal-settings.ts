/**
 * «إعدادات الجهاز»: how THIS reception PC behaves, kept in its browser (localStorage, per center origin), never on the
 * server — two desks of one center may have different printers and scanners. Every read and write is guarded: private
 * windows, a full quota or a blocked storage fall back to the defaults without breaking the screen.
 * Pure: unit-tested in terminal-settings.spec.ts.
 */
import { RECEIPT_PAPERS, type ReceiptPaper } from '@ecms/shared';
import { SCAN_GAP_DEFAULT_MS } from './scan-router';

export interface TerminalSettings {
  /** the receipt paper of this desk's printer; null = the center's «مقاس الورق» */
  paper: ReceiptPaper | null;
  /** a short tone after a scan, a payment, a check-in (and a low one on an error) */
  beep: boolean;
  /** print the receipt right after «تحصيل وطباعة» (off: only «إعادة طباعة الإيصال» prints) */
  autoPrint: boolean;
  /** full screen when the reception screen opens, or on its first touch or scan (AutoFullscreen) */
  autoFullscreen: boolean;
  /** clear the student this many seconds after a payment (0 = never) */
  autoClearSec: number;
  /** clear the student after this many seconds without a touch or a key (0 = never) */
  idleSec: number;
  /** keys closer than this are the scanner (ScanRouter) */
  scanGapMs: number;
}

export const TERMINAL_DEFAULTS: Readonly<TerminalSettings> = {
  paper: null, beep: true, autoPrint: true, autoFullscreen: true, autoClearSec: 8, idleSec: 60, scanGapMs: SCAN_GAP_DEFAULT_MS,
};

/** [min, max] of the number settings (a value outside is brought back into the range). */
export const TERMINAL_LIMITS = {
  autoClearSec: [0, 300],
  idleSec: [0, 3600],
  scanGapMs: [10, 300],
} as const satisfies Record<'autoClearSec' | 'idleSec' | 'scanGapMs', readonly [number, number]>;

export const TERMINAL_STORAGE_KEY = 'ecms.pos.terminal';

type NumberKey = keyof typeof TERMINAL_LIMITS;

function clampInt(v: unknown, key: NumberKey): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return TERMINAL_DEFAULTS[key];
  const [min, max] = TERMINAL_LIMITS[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Whatever was stored (or typed) → valid settings: unknown fields dropped, each bad value back to its default. */
export function sanitizeTerminalSettings(raw: unknown): TerminalSettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const paper = typeof o['paper'] === 'string' && (RECEIPT_PAPERS as readonly string[]).includes(o['paper']) ? (o['paper'] as ReceiptPaper) : null;
  return {
    paper,
    beep: typeof o['beep'] === 'boolean' ? o['beep'] : TERMINAL_DEFAULTS.beep,
    autoPrint: typeof o['autoPrint'] === 'boolean' ? o['autoPrint'] : TERMINAL_DEFAULTS.autoPrint,
    autoFullscreen: typeof o['autoFullscreen'] === 'boolean' ? o['autoFullscreen'] : TERMINAL_DEFAULTS.autoFullscreen,
    autoClearSec: clampInt(o['autoClearSec'], 'autoClearSec'),
    idleSec: clampInt(o['idleSec'], 'idleSec'),
    scanGapMs: clampInt(o['scanGapMs'], 'scanGapMs'),
  };
}

/** The browser's localStorage, or null when it cannot be reached (the getter itself may throw). */
export function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** This desk's settings (the defaults when nothing is stored, the storage is blocked or the value is broken). */
export function readTerminalSettings(storage: Pick<Storage, 'getItem'> | null = defaultStorage()): TerminalSettings {
  try {
    const raw = storage?.getItem(TERMINAL_STORAGE_KEY);
    return sanitizeTerminalSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...TERMINAL_DEFAULTS };
  }
}

/** Keep the settings on this desk; returns what was kept (sanitized) and whether the browser took it. */
export function writeTerminalSettings(
  value: Partial<TerminalSettings>, storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): { settings: TerminalSettings; stored: boolean } {
  const settings = sanitizeTerminalSettings({ ...TERMINAL_DEFAULTS, ...value });
  try {
    if (!storage) return { settings, stored: false };
    storage.setItem(TERMINAL_STORAGE_KEY, JSON.stringify(settings));
    return { settings, stored: true };
  } catch {
    return { settings, stored: false };
  }
}
