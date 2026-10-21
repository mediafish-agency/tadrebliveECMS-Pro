/**
 * MathLive 0.111.0 for the equation popover's «محرر المعادلات» tab (L-W1; §7.6; CONTRACTS «Phase 9 — step 0 / S»,
 * S2). Its OWN dynamic import (~223 KB gz, the staff authoring chunk only: learning-bundle.spec.ts); no `eval`, no
 * worker, sounds off. Its woff2 fonts are KaTeX 0.19.0's byte for byte, so `fontsDirectory` is KaTeX's folder (one
 * copy, one cache). The fixed macros (LRN_MATH_MACROS) are taught to every math-field so `\abs{x}` or `\R` type and
 * round-trip as the same LaTeX the renderers expand. The keyboard and menus speak the app's language.
 */
import { LRN_MATH_ASSETS, LRN_MATH_MACROS } from '@ecms/shared';

/** The part of MathLive's MathfieldElement the popover uses. */
export interface LrnMathfield extends HTMLElement {
  value: string;
  macros: Readonly<Record<string, unknown>>;
  mathVirtualKeyboardPolicy: 'auto' | 'manual' | 'sandboxed';
  smartFence: boolean;
  insert(latex: string, options?: { selectionMode?: 'placeholder' | 'after' | 'before' | 'item'; format?: string; focus?: boolean }): boolean;
  executeCommand(command: unknown): boolean;
  getValue(format?: string): string;
  focus(): void;
}

interface MathliveModule {
  MathfieldElement: {
    new (options?: Record<string, unknown>): LrnMathfield;
    fontsDirectory: string | null;
    soundsDirectory: string | null;
    locale: string;
  };
}

let mathlive: Promise<MathliveModule> | null = null;

/** Import MathLive once (a failed import is retried next time) and set its global options. */
export function loadMathlive(): Promise<MathliveModule> {
  mathlive ??= (import('mathlive') as unknown as Promise<MathliveModule>).then((m) => {
    m.MathfieldElement.fontsDirectory = LRN_MATH_ASSETS.mathliveFonts;
    m.MathfieldElement.soundsDirectory = null;
    return m;
  }).catch((e: unknown) => {
    mathlive = null;
    throw e;
  });
  return mathlive;
}

/** LRN_MATH_MACROS in MathLive's dictionary shape (no backslash; `args` counted from `#n`). */
export function mathliveMacros(): Record<string, { def: string; args: number; captureSelection: boolean; expand: boolean }> {
  const out: Record<string, { def: string; args: number; captureSelection: boolean; expand: boolean }> = {};
  for (const [name, def] of Object.entries(LRN_MATH_MACROS)) {
    const args = Math.max(0, ...[...def.matchAll(/#(\d)/g)].map((m) => Number(m[1])));
    out[name.replace(/^\\/, '')] = { def, args, captureSelection: false, expand: false };
  }
  return out;
}

/**
 * A new math-field for `lang`, mounted in `host`, holding `latex`. MathLive refuses most properties before the element
 * is mounted ("Mathfield not mounted"), so it is mounted first and configured on its `mount` event (only the keyboard policy is a constructor option). Its own
 * toolbar toggles the virtual keyboard (Arabic labels with `locale = 'ar'`).
 */
export async function createMathfield(latex: string, lang: 'ar' | 'en', host: HTMLElement, attrs: Record<string, string> = {}): Promise<LrnMathfield> {
  const { MathfieldElement } = await loadMathlive();
  MathfieldElement.locale = lang;
  const mf = new MathfieldElement({ mathVirtualKeyboardPolicy: 'manual' });
  mf.setAttribute('dir', 'ltr');
  for (const [k, v] of Object.entries(attrs)) mf.setAttribute(k, v);
  // appended outside Angular's style scoping: its look through the CSSOM (no inline style attribute for the CSP)
  Object.assign(mf.style, {
    display: 'block', inlineSize: '100%', boxSizing: 'border-box', fontSize: '1.5em', padding: '8px 12px',
    border: '1px solid var(--ecms-border-strong)', borderRadius: 'var(--ecms-radius-m)', background: 'var(--ecms-surface)',
  } satisfies Partial<CSSStyleDeclaration>);
  const mounted = new Promise<void>((resolve) => mf.addEventListener('mount', () => resolve(), { once: true }));
  host.appendChild(mf);
  await Promise.race([mounted, new Promise((r) => setTimeout(r, 1500))]);
  mf.macros = { ...mf.macros, ...mathliveMacros() };
  mf.smartFence = true;
  mf.value = latex;
  return mf;
}

/** A palette entry's LaTeX for MathLive: a `wrap` entry takes the selection in its first `#?` (MathLive's `#@`). */
export const mathliveInsertText = (latex: string, kind: 'insert' | 'wrap'): string => (kind === 'wrap' ? latex.replace('#?', '#@') : latex);
