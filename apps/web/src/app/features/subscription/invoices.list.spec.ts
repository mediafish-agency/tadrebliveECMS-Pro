import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * «الفواتير»'s PDF link (Q1): its accessible name contains its visible text «PDF» (WCAG 2.5.3 label in name). axe-core
 * 4.14's `label-content-name-mismatch` drops parenthesized words from the name before comparing — an aria-label
 * «الفاتورة (PDF) INV/…» no longer contains «PDF», which failed e2e/subscription-plans.spec.ts D (serious). The link
 * is named by its content: the visible «PDF» and a visually hidden «للفاتورة INV/…».
 */
const src = readFileSync(new URL('./invoices.list.ts', import.meta.url), 'utf8');
const i18n = (lang: 'ar' | 'en') => JSON.parse(readFileSync(new URL(`../../../../public/i18n/subscription/${lang}.json`, import.meta.url), 'utf8')) as Record<string, unknown>;
const NUMBER = 'INV/2026/00012';

function t(dict: Record<string, unknown>, key: string, params: Record<string, string> = {}): string {
  const v = key.replace(/^subscription\./, '').split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
  expect(typeof v, key).toBe('string');
  return (v as string).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, p: string) => params[p] ?? '');
}

/** The template's `{{ 'key' | transloco }}` / `{{ 'key' | transloco: { number: inv.number } }}` and `{{ inv.number }}` in a language. */
const render = (html: string, dict: Record<string, unknown>) => html
  .replace(/\{\{\s*'([\w.]+)'\s*\|\s*transloco(?:\s*:\s*\{\s*number:\s*inv\.number\s*\})?\s*\}\}/g, (_, k: string) => t(dict, k, { number: NUMBER }))
  .replace(/\{\{\s*inv\.number\s*\}\}/g, NUMBER);
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** axe-core 4.14's tokens of a name or a label: NFKD, parenthesized parts dropped, letters and digits only, lower case. */
const tokens = (s: string) => s.normalize('NFKD').replace(/\([^()]*\)/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
/** WCAG 2.5.3 as axe-core 4.14 checks it: the visible text's words, in order, inside the name's. */
function labelInName(visible: string, name: string): boolean {
  const v = tokens(visible);
  const n = tokens(name);
  if (!v.length) return true;
  return n.some((_, i) => v.every((w, j) => n[i + j] === w));
}

describe('the invoices list: the PDF link is named by what it shows (axe label-content-name-mismatch, WCAG 2.5.3)', () => {
  const link = /<a class="pdf-link"([^>]*)>([\s\S]*?)<\/a>/.exec(src);

  it('the link is found in the template', () => {
    expect(link).not.toBeNull();
  });

  for (const lang of ['ar', 'en'] as const) {
    it(`${lang}: its accessible name contains its visible text, and names the invoice`, () => {
      const [, attrs, inner] = link!;
      const dict = i18n(lang);
      // what a sighted user reads: the content without the icon and without the visually hidden part
      const visible = text(render(inner!.replace(/<tui-icon[^>]*\/>/g, '').replace(/<span class="sr">[\s\S]*?<\/span>/g, ''), dict));
      expect(visible).toBe('PDF');
      // the accessible name: an aria-label wins over the content
      const aria = /\[attr\.aria-label\]="\(?'([\w.]+)'\s*\|\s*transloco\)?(\s*\+\s*' '\s*\+\s*inv\.number)?"/.exec(attrs!);
      const name = aria ? `${t(dict, aria[1]!)}${aria[2] ? ` ${NUMBER}` : ''}` : text(render(inner!.replace(/<tui-icon[^>]*\/>/g, ''), dict));
      expect(labelInName(visible, name), `«${visible}» in «${name}»`).toBe(true);
      expect(name).toContain(NUMBER);
    });
  }
});
