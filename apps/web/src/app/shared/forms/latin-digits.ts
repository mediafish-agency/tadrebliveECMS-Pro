import { DOCUMENT, DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { toLatinDigits } from '@ecms/shared';

/** Arabic-Indic / Persian digits and the Arabic decimal (U+066B) / thousands (U+066C) separators */
const NON_LATIN_DIGIT = /[\u0660-\u0669\u06F0-\u06F9\u066B\u066C]/;

/**
 * Arabic-Indic digits (٠-٩ / ۰-۹ from Arabic phone keyboards) → Latin digits, BEFORE Taiga/Maskito masks see them.
 * Listens to `beforeinput` in the capture phase on a wrapper element, so it runs ahead of the mask's own listener
 * on the <input>, cancels the original insertion and re-inserts the converted text (typing and paste).
 * Call from a component/directive constructor: `useLatinDigits()` (host element) or pass an element.
 */
export function useLatinDigits(target?: HTMLElement): void {
  const el = target ?? (inject(ElementRef).nativeElement as HTMLElement);
  const doc = inject(DOCUMENT);
  const handler = (e: Event) => {
    const ev = e as InputEvent;
    const input = ev.target;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
    const data = ev.data ?? ev.dataTransfer?.getData('text/plain') ?? null;
    if (!data || !NON_LATIN_DIGIT.test(data)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    // execCommand keeps the native undo stack and fires a fresh beforeinput/input pair with Latin digits
    doc.execCommand('insertText', false, toLatinDigits(data));
  };
  el.addEventListener('beforeinput', handler, { capture: true });
  inject(DestroyRef).onDestroy(() => el.removeEventListener('beforeinput', handler, { capture: true }));
}

/** Attribute form of useLatinDigits(): `<tui-textfield ecmsLatinDigits>…<input tuiInputNumber/></tui-textfield>` */
@Directive({ selector: '[ecmsLatinDigits]' })
export class LatinDigits {
  constructor() {
    useLatinDigits();
  }
}
