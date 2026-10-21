import type { BeepKind } from './beep';

/**
 * OWNER: P8-C (Phase 8, docs/PHASE8-APPS-PLAN.md §3). The reception screen's and the self check-in device's feedback
 * after a scan, a payment or a check-in. The web's is `Beeper` (./beep.ts: WebAudio tones); the app's adds haptics
 * (`@capacitor/haptics`) to the same tones. Never throws: no audio is just silence.
 */
export abstract class FeedbackPort {
  abstract play(kind: BeepKind): void;
  /** Release the audio device (the page is going away). */
  abstract close(): void;
}
