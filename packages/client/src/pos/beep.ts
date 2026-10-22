/**
 * Short tones for the reception screen and the self check-in device (WebAudio, no sound files): a high chirp for
 * success, two mid beeps for a warning («متأخر», «مسجل مسبقًا»), a low buzz for an error («راجع الاستقبال»).
 * Browsers start audio suspended until the page is touched; the kiosk shortcut of docs/POS-SETUP.md allows it at once
 * (--autoplay-policy=no-user-gesture-required). Never throws: no audio is just silence.
 */
import type { FeedbackPort } from './feedback.port';

export type BeepKind = 'success' | 'warn' | 'error';

interface Tone {
  freq: number;
  ms: number;
  type: OscillatorType;
  /** pause before the next tone */
  gapMs?: number;
}

const TONES: Record<BeepKind, readonly Tone[]> = {
  success: [{ freq: 1320, ms: 90, type: 'sine', gapMs: 20 }, { freq: 1760, ms: 110, type: 'sine' }],
  warn: [{ freq: 740, ms: 110, type: 'triangle', gapMs: 80 }, { freq: 740, ms: 110, type: 'triangle' }],
  error: [{ freq: 196, ms: 380, type: 'square' }],
};
const VOLUME = 0.12;

type AudioCtor = new () => AudioContext;

export class Beeper implements FeedbackPort {
  private ctx: AudioContext | null = null;

  constructor(private readonly enabled: () => boolean = () => true) {}

  play(kind: BeepKind): void {
    if (!this.enabled()) return;
    try {
      const ctx = this.context();
      if (!ctx) return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      let at = ctx.currentTime + 0.01;
      for (const tone of TONES[kind]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = tone.type;
        osc.frequency.value = tone.freq;
        const end = at + tone.ms / 1000;
        // a short ramp in and out: no click
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(VOLUME, at + 0.01);
        gain.gain.setValueAtTime(VOLUME, end - 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(end + 0.01);
        at = end + (tone.gapMs ?? 0) / 1000;
      }
    } catch {
      /* no audio on this device */
    }
  }

  /** Release the audio device (the page is going away). */
  close(): void {
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const w = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    this.ctx = Ctor ? new Ctor() : null;
    return this.ctx;
  }
}
