/**
 * Barcode / QR scanners are USB keyboards: a scan is a burst of key presses, much faster than a person types, usually
 * ended by Enter (some scanners send Tab, some nothing). The reception screen and the self check-in device listen to the
 * whole document (one keydown listener, capture phase) and tell the two apart:
 *  - a BURST — every key within the terminal's scan gap (default 60 ms) of the previous one — of at least
 *    SCAN_MIN_CHARS characters, ended by Enter, Tab or a pause, is a scan (`onScan`); its Enter / Tab is swallowed, so
 *    it never presses the focused button (Enter never submits money);
 *  - anything slower is a person: each key goes to the active target (`onType`, e.g. the «تحصيل» amount) once the gap
 *    has passed.
 * Keys typed in a real text field (input, textarea, contenteditable) and IME composition are left alone: the field
 * gets them as usual — except in the POS's own boxes (`fieldScan`), where a long burst ended by Enter is still taken as
 * a scan and the box gets its text back. While the amount is the target, digits are a person typing an amount unless
 * they end with Enter / Tab and look like a code, or are a checksum-valid EAN-8 / EAN-13 / UPC-A (a book's barcode,
 * «الكتب والمذكرات»: no amount has 8 or more digits with a right check digit) — with or without a suffix. A late suffix (Enter within 150 ms after a scan) is swallowed too. A burst is decoded through KeyboardEvent.code (`scanKeyChar`, the US key), so a PC left on the
 * Arabic layout still scans «ST00001», not «ٍلإ00001».
 * Pure (no Angular, no DOM types needed): unit-tested in scan-router.spec.ts.
 */
import { eanValid, scanKeyChar } from '@ecms/shared';

/** A burst shorter than this is a person typing fast, not a scan. */
export const SCAN_MIN_CHARS = 4;
/** In a POS text field (a score, a note, the reference) only a burst this long ended by Enter / Tab is a scan. */
export const FIELD_SCAN_MIN_CHARS = 6;
/** A lone Enter / Tab this soon after a scan is its late suffix (the scanner paused before it): swallowed too. */
export const SUFFIX_GRACE_MS = 150;
/** Keys closer than this are a scanner (the terminal setting «الفاصل بين ضغطات القارئ»). */
export const SCAN_GAP_DEFAULT_MS = 60;
/** The longest scan kept (POS_LIMITS.queryMax is 100: longer text is cut by the caller). */
const BUFFER_MAX = 200;

/** The KeyboardEvent fields the router reads (a real KeyboardEvent, or a plain object in tests). */
export interface ScanKeyEvent {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target: unknown;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface ScanRouterOptions {
  /** a scan (decoded, trimmed, never empty) */
  onScan: (text: string) => void;
  /** a key a person typed outside text fields: one printable character, or 'Backspace' / 'Delete' / 'Escape' */
  onType?: (key: string) => void;
  /** the terminal's scan gap in ms (read on every key, so a settings change applies at once) */
  gapMs?: () => number;
  /**
   * A text field the router handles anyway (the self check-in device's hidden input, which only keeps the focus): its
   * keys are routed like the document's and never typed into it.
   */
  captureIn?: (target: unknown) => boolean;
  /**
   * A text field where a person types (the POS score, note and reference boxes) but a scan must not get lost: its keys
   * still go into it, and a burst of at least FIELD_SCAN_MIN_CHARS ended by Enter / Tab is a scan — the field gets
   * back the text it had before the burst (with an `input` event) and the Enter never reaches it.
   */
  fieldScan?: (target: unknown) => boolean;
  /**
   * The amount is the active target («تحصيل»): a burst of digits is a person typing an amount, unless it ends with Enter
   * / Tab and looks like a code (four or more digits starting with 0: a padded code, a mobile number), or it is a
   * checksum-valid EAN-8 / EAN-13 / UPC-A (a book's barcode: a scan with or without a suffix).
   */
  digitsAreTyping?: () => boolean;
  /** clock and timers (tests) */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface BufferedKey {
  key: string;
  code: string;
  shift: boolean;
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'OS', 'Fn']);
const EDIT_KEYS = new Set(['Backspace', 'Delete', 'Escape']);
const SUFFIX_KEYS = new Set(['Enter', 'NumpadEnter', 'Tab']);
const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** A single printable ASCII character (what the US layout types). */
const isAscii = (key: string): boolean => key.length === 1 && key >= ' ' && key <= '~';
const DIGITS_ONLY = /^[0-9.]+$/;
const CODE_LIKE_DIGITS = /^0[0-9]{3,}$/;

/** A book's barcode (inventory.ts classifyScan): an EAN-8 / EAN-13 with its check digit right, or a UPC-A (EAN-13 with a leading 0). */
export function isItemBarcode(digits: string): boolean {
  return eanValid(digits) || (digits.length === 12 && /^\d+$/.test(digits) && eanValid(`0${digits}`));
}

/** The key types into the focused element: an input that holds text, a textarea, a select or contenteditable. */
export function isTextField(target: unknown): boolean {
  const t = target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null | undefined;
  if (!t || typeof t.tagName !== 'string') return false;
  if (t.isContentEditable === true) return true;
  const tag = t.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  return !NON_TEXT_INPUTS.has(String(t.type ?? 'text').toLowerCase());
}

/**
 * The text of a burst: the keys as typed when they are all ASCII (the US layout: Caps Lock and the scanner's own Shift
 * are already applied), else every key through its code (`scanKeyChar`: another layout was active).
 */
export function decodeBurst(keys: readonly BufferedKey[]): string {
  if (keys.every((k) => isAscii(k.key))) return keys.map((k) => k.key).join('').trim();
  return keys.map((k) => scanKeyChar(k.code, k.shift) ?? (isAscii(k.key) ? k.key : '')).join('').trim();
}

/** Routes the document's key presses: scans to `onScan`, a person's typing to `onType`. One per page. */
export class ScanRouter {
  private buf: BufferedKey[] = [];
  private lastAt = 0;
  private timer: unknown = null;
  /** the POS field the burst is typed into (fieldScan), and its text before the burst */
  private field: unknown = null;
  private fieldStart: string | null = null;
  /** when the last scan was emitted (a late suffix within SUFFIX_GRACE_MS is swallowed) */
  private lastScanAt = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly opts: ScanRouterOptions) {
    this.now = opts.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  private gap(): number {
    const g = this.opts.gapMs?.() ?? SCAN_GAP_DEFAULT_MS;
    return Number.isFinite(g) && g > 0 ? g : SCAN_GAP_DEFAULT_MS;
  }

  /** Listen on `doc` (keydown, capture phase); returns the function that stops it. */
  attach(doc: Pick<Document, 'addEventListener' | 'removeEventListener'>): () => void {
    const listener = (e: Event) => this.handle(e as KeyboardEvent);
    doc.addEventListener('keydown', listener, true);
    return () => {
      doc.removeEventListener('keydown', listener, true);
      this.reset();
    };
  }

  /** Forget a burst in progress (the page is going away, or the screen was cleared). */
  reset(): void {
    this.stopTimer();
    this.buf = [];
    this.field = null;
    this.fieldStart = null;
  }

  handle(e: ScanKeyEvent): void {
    if (e.isComposing || e.keyCode === 229) return;
    const captured = !!this.opts.captureIn?.(e.target);
    const inField = !captured && isTextField(e.target);
    const fieldTarget = inField && this.opts.fieldScan?.(e.target) ? e.target : null;
    if (inField && !fieldTarget) {
      // a field took the focus in the middle of a burst: what came before was typed outside it
      if (this.buf.length) this.settle();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (this.buf.length) this.settle();
      return;
    }
    if (MODIFIERS.has(e.key)) return; // the scanner's own Shift between the characters

    const now = this.now();
    // the previous burst ended in a pause the timer has not reported yet (keys dispatched back to back), or it was
    // typed somewhere else (a field burst and a page burst never mix)
    if (this.buf.length && (now - this.lastAt > this.gap() || this.field !== fieldTarget)) this.settle();

    if (SUFFIX_KEYS.has(e.key) || SUFFIX_KEYS.has(e.code)) {
      if (this.isScan(true)) {
        e.preventDefault();
        e.stopPropagation();
        this.emitScan(now);
      } else if (!this.buf.length && now - this.lastScanAt <= SUFFIX_GRACE_MS) {
        // the scanner's CR after a pause: the scan was already taken, its suffix never presses anything
        e.preventDefault();
        e.stopPropagation();
        this.lastScanAt = Number.NEGATIVE_INFINITY;
      } else {
        if (this.buf.length) this.settle(false);
        if (captured) e.preventDefault();
      }
      return;
    }

    // a key that types a character on the US layout (whatever the active layout types), or an ASCII key of its own
    const char = scanKeyChar(e.code, e.shiftKey) !== null || isAscii(e.key);
    if (!char) {
      // arrows, F-keys, Backspace…: a person (in a POS field the field handles them itself)
      if (this.buf.length) this.settle(false);
      if (EDIT_KEYS.has(e.key) && !fieldTarget) this.opts.onType?.(e.key);
      if (captured && EDIT_KEYS.has(e.key)) e.preventDefault();
      return;
    }
    if (captured) e.preventDefault();
    if (!this.buf.length) {
      this.field = fieldTarget;
      const v = (fieldTarget as { value?: unknown } | null)?.value;
      this.fieldStart = typeof v === 'string' ? v : null;
    }
    if (this.buf.length < BUFFER_MAX) this.buf.push({ key: e.key, code: e.code, shift: e.shiftKey });
    this.lastAt = now;
    this.stopTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.settle();
    }, this.gap());
  }

  /**
   * Is the burst in the buffer a scan? At least SCAN_MIN_CHARS keys (each within the gap of the previous one); in a POS
   * field at least FIELD_SCAN_MIN_CHARS and only with a suffix; digits while the amount is the target only with a
   * suffix and a code-like shape — or a book's barcode (isItemBarcode), suffix or not.
   */
  private isScan(suffix: boolean): boolean {
    if (this.field) return suffix && this.buf.length >= FIELD_SCAN_MIN_CHARS;
    if (this.buf.length < SCAN_MIN_CHARS) return false;
    if (this.opts.digitsAreTyping?.()) {
      const text = this.buf.map((k) => (isAscii(k.key) ? k.key : (scanKeyChar(k.code, k.shift) ?? k.key))).join('');
      if (DIGITS_ONLY.test(text)) return isItemBarcode(text) || (suffix && CODE_LIKE_DIGITS.test(text));
    }
    return true;
  }

  /** The burst is over (a pause, another key, a short suffix): a scan when it is one, else a person typing. */
  private settle(byPause = true): void {
    this.stopTimer();
    if (byPause && this.isScan(false)) {
      this.emitScan(this.now());
      return;
    }
    if (this.field) {
      // typed into the field itself: it already has the text
      this.buf = [];
      this.field = null;
      this.fieldStart = null;
      return;
    }
    this.flushTyped();
  }

  private emitScan(now: number): void {
    this.stopTimer();
    const text = decodeBurst(this.buf);
    this.buf = [];
    if (this.field) this.restoreField();
    this.field = null;
    this.fieldStart = null;
    this.lastScanAt = now;
    if (text) this.opts.onScan(text);
  }

  /** The field the scan was typed into gets back its text from before the burst (and tells its bindings). */
  private restoreField(): void {
    const t = this.field as { value?: unknown; dispatchEvent?: (e: Event) => boolean } | null;
    if (!t || typeof t.value !== 'string' || this.fieldStart === null) return;
    t.value = this.fieldStart;
    try {
      t.dispatchEvent?.(new Event('input', { bubbles: true }));
    } catch {
      /* no DOM events here (tests) */
    }
  }

  private flushTyped(): void {
    this.stopTimer();
    const keys = this.buf;
    this.buf = [];
    this.field = null;
    this.fieldStart = null;
    if (!this.opts.onType) return;
    // a person types in their own layout: the key as typed (an Arabic letter, the lam-alef pair), never re-mapped
    for (const k of keys) {
      const typed = k.key.length === 1 || (k.key.length === 2 && !isAscii(k.key.charAt(0)));
      const ch = typed ? k.key : (scanKeyChar(k.code, k.shift) ?? '');
      if (ch) this.opts.onType(ch);
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }
}
