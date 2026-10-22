/**
 * OWNER: P8-C (Phase 8, docs/PHASE8-APPS-PLAN.md §3). Keeps the screen on while the reception screen or the self
 * check-in device is open. The web's is `ScreenWakeLock` (./wake-lock.ts: the Screen Wake Lock API, asked again when
 * the tab comes back); the app's uses `@capacitor-community/keep-awake`. Silently nothing where unsupported.
 */
export abstract class WakeLockPort {
  /** Keep the screen on (a no-op while held). */
  abstract request(): Promise<void>;
  /** The page is going away: let the screen sleep again. */
  abstract release(): void;
}
