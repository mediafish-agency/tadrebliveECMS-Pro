import { describe, expect, it, vi } from 'vitest';
import { ScreenWakeLock, type WakeLockLike } from './wake-lock';

function fakeLock(): WakeLockLike & { release: ReturnType<typeof vi.fn> } {
  return { release: vi.fn(async () => undefined), addEventListener: vi.fn() };
}

describe('ScreenWakeLock', () => {
  it('asks once, keeps the lock, releases it with the page', async () => {
    const lock = fakeLock();
    const request = vi.fn(async () => lock);
    const w = new ScreenWakeLock(() => ({ request }));
    await w.request();
    await w.request();
    expect(request).toHaveBeenCalledTimes(1);
    expect(w.held).toBe(true);
    w.release();
    expect(lock.release).toHaveBeenCalledTimes(1);
    expect(w.held).toBe(false);
    await w.request();
    expect(request).toHaveBeenCalledTimes(1); // never again once the page is gone
  });

  it('a request answered after the page is gone is released at once', async () => {
    const lock = fakeLock();
    let answer!: (l: WakeLockLike) => void;
    const w = new ScreenWakeLock(() => ({ request: () => new Promise<WakeLockLike>((r) => (answer = r)) }));
    const asked = w.request();
    w.release();
    answer(lock);
    await asked;
    expect(lock.release).toHaveBeenCalledTimes(1);
    expect(w.held).toBe(false);
  });

  it('unsupported or refused: nothing, never throws', async () => {
    await expect(new ScreenWakeLock(() => null).request()).resolves.toBeUndefined();
    const refused = new ScreenWakeLock(() => ({ request: async () => { throw new Error('NotAllowedError'); } }));
    await expect(refused.request()).resolves.toBeUndefined();
    expect(refused.held).toBe(false);
  });
});
