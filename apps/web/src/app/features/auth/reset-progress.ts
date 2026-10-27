/** Pure pieces of /reset-progress (reset-progress.page.ts; center-reset.spec.ts): what a boot answer means, and when to ask again. */
import { resettingRetryMs } from '../../core/context/center-resetting';

export type ResetProgress = 'waiting' | 'failed' | 'done';

/**
 * The boot's error after one try (AppContext.error): none = the center answers (the reset is done); `tenant_reset_failed`
 * = it stopped after a failure; anything else (still resetting, a network hiccup) = keep waiting.
 */
export const progressOf = (bootError: string | null): ResetProgress =>
  bootError === null ? 'done' : bootError === 'tenant_reset_failed' ? 'failed' : 'waiting';

/** The wait before the next try: every 3 s while resetting, the boot error's minute after a failure. */
export const progressDelayMs = (state: ResetProgress): number => (state === 'failed' ? resettingRetryMs('tenant_reset_failed') : 3_000);
