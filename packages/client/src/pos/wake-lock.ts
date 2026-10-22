/**
 * The Screen Wake Lock of the reception screen and the self check-in device: the screen stays on while the page is
 * open (asked again when the tab comes back, since the browser drops it when hidden). A request that resolves after the
 * page is gone is released at once. Silently nothing where unsupported or refused (an insecure origin, a battery saver).
 */
import type { WakeLockPort } from './wake-lock.port';

export interface WakeLockLike {
  release(): Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

export interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockLike>;
}

export class ScreenWakeLock implements WakeLockPort {
  private lock: WakeLockLike | null = null;
  private asking = false;
  private released = false;

  constructor(private readonly api: () => WakeLockApi | null | undefined) {}

  /** Keep the screen on (no-op while held, asked or released for good). */
  async request(): Promise<void> {
    if (this.released || this.lock || this.asking) return;
    const api = this.api();
    if (!api) return;
    this.asking = true;
    try {
      const lock = await api.request('screen');
      if (this.released) {
        // the page went away while the browser was answering
        void lock.release().catch(() => undefined);
        return;
      }
      this.lock = lock;
      lock.addEventListener?.('release', () => {
        if (this.lock === lock) this.lock = null;
      });
    } catch {
      this.lock = null;
    } finally {
      this.asking = false;
    }
  }

  /** The page is going away: let the screen sleep again, now and for any request still being answered. */
  release(): void {
    this.released = true;
    const lock = this.lock;
    this.lock = null;
    void lock?.release().catch(() => undefined);
  }

  get held(): boolean {
    return !!this.lock;
  }
}

/** The browser's wake lock API, when there is one. */
export function browserWakeLock(win: Window | null | undefined): () => WakeLockApi | null {
  return () => (win?.navigator as (Navigator & { wakeLock?: WakeLockApi }) | undefined)?.wakeLock ?? null;
}
