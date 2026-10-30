/** The desktop app's update gate (platform/app-public/desktop-version.controller.ts): pure, and it never locks anyone out. */
import { describe, expect, it } from 'vitest';
import { desktopVersionAnswer } from '../../src/platform/app-public/desktop-version.controller.js';

describe('desktopVersionAnswer', () => {
  const rel = { min: '0.3.0', downloads: false };

  it('force below the minimum, ok at or above it', () => {
    expect(desktopVersionAnswer(rel, '0.2.9')).toEqual({ status: 'force', min: '0.3.0' });
    expect(desktopVersionAnswer(rel, '0.3.0')).toEqual({ status: 'ok', min: '0.3.0' });
    expect(desktopVersionAnswer(rel, '1.0.0')).toEqual({ status: 'ok', min: '0.3.0' });
  });

  it('no setting, no minimum, a malformed version or minimum: ok', () => {
    expect(desktopVersionAnswer(null, '0.1.0')).toEqual({ status: 'ok', min: null });
    expect(desktopVersionAnswer({ min: null, downloads: true }, '0.1.0')).toEqual({ status: 'ok', min: null });
    for (const version of ['nonsense', undefined, ['0.1.0'], { a: 1 }, '']) {
      expect(desktopVersionAnswer(rel, version).status, String(version)).toBe('ok');
    }
    expect(desktopVersionAnswer({ min: 'soon', downloads: false }, '0.1.0')).toEqual({ status: 'ok', min: null });
  });
});
