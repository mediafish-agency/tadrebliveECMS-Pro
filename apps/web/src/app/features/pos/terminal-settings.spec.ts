import { describe, expect, it } from 'vitest';
import {
  TERMINAL_DEFAULTS, TERMINAL_STORAGE_KEY, readTerminalSettings, sanitizeTerminalSettings, writeTerminalSettings,
} from './terminal-settings';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('terminal settings «إعدادات الجهاز» (localStorage)', () => {
  it('defaults: center paper, beep, auto print, clear after 8 s, idle 60 s, scan gap 60 ms', () => {
    expect(TERMINAL_DEFAULTS).toEqual({ paper: null, beep: true, autoPrint: true, autoFullscreen: true, autoClearSec: 8, idleSec: 60, scanGapMs: 60 });
    expect(readTerminalSettings(memoryStorage())).toEqual(TERMINAL_DEFAULTS);
    expect(readTerminalSettings(null)).toEqual(TERMINAL_DEFAULTS);
  });

  it('a round trip keeps every value', () => {
    const storage = memoryStorage();
    const saved = { paper: '58mm' as const, beep: false, autoPrint: false, autoFullscreen: false, autoClearSec: 0, idleSec: 120, scanGapMs: 40 };
    expect(writeTerminalSettings(saved, storage)).toEqual({ settings: saved, stored: true });
    expect(JSON.parse(storage.data.get(TERMINAL_STORAGE_KEY)!)).toEqual(saved);
    expect(readTerminalSettings(storage)).toEqual(saved);
  });

  it('broken JSON, wrong types, unknown papers and fields fall back to the defaults', () => {
    expect(readTerminalSettings(memoryStorage({ [TERMINAL_STORAGE_KEY]: '{oops' }))).toEqual(TERMINAL_DEFAULTS);
    expect(sanitizeTerminalSettings({ paper: 'a4', beep: 'yes', autoPrint: 1, idleSec: 'x', extra: true })).toEqual(TERMINAL_DEFAULTS);
    expect(sanitizeTerminalSettings(null)).toEqual(TERMINAL_DEFAULTS);
    expect(sanitizeTerminalSettings([])).toEqual(TERMINAL_DEFAULTS);
  });

  it('numbers are whole and brought into range; numeric strings (a typed field) are read', () => {
    expect(sanitizeTerminalSettings({ autoClearSec: -5, idleSec: 99_999, scanGapMs: 2 })).toMatchObject({ autoClearSec: 0, idleSec: 3600, scanGapMs: 10 });
    expect(sanitizeTerminalSettings({ autoClearSec: '12', idleSec: 30.6, scanGapMs: '80' })).toMatchObject({ autoClearSec: 12, idleSec: 31, scanGapMs: 80 });
  });

  it('a storage that throws (private window, quota) never breaks the screen', () => {
    const throwing = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(readTerminalSettings(throwing)).toEqual(TERMINAL_DEFAULTS);
    const r = writeTerminalSettings({ beep: false }, throwing);
    expect(r.stored).toBe(false);
    expect(r.settings.beep).toBe(false);
    expect(writeTerminalSettings({}, null).stored).toBe(false);
  });
});
