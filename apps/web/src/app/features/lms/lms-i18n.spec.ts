/**
 * The `lms` i18n scope: Arabic and English hold the same keys, none empty, and every literal 'lms.…' key the LMS
 * screens name (features/lms and the settings section «المنصة التعليمية») exists — «إيقاف مؤقت» / «استئناف» included.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, 'lms', `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const get = (o: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);

const FILES = [
  ...readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).map((f) => join(HERE, f)),
  resolve(HERE, '../settings/center/lms.section.ts'),
];

/** Every literal 'lms.<key>' of the files (a key built at run time ends with '.' and is left out). */
function usedKeys(): Set<string> {
  const out = new Set<string>();
  for (const f of FILES) for (const m of readFileSync(f, 'utf8').matchAll(/'lms\.([a-zA-Z0-9_.-]+)'/g)) if (!/[._]$/.test(m[1]!)) out.add(m[1]!);
  return out;
}

describe('the lms i18n scope', () => {
  const ar = load('ar');
  const en = load('en');

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    for (const k of keys(ar)) {
      expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
      expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
    }
  });

  it('every key the LMS screens name exists', () => {
    const have = new Set(keys(ar));
    const used = usedKeys();
    // the hold / release texts are among them (the scan reaches the dialogs and the actions)
    for (const k of ['actions.hold', 'actions.release', 'actions.holdMessage', 'actions.releaseMessage', 'hold.chip', 'hold.by', 'hold.reasonField']) {
      expect(used.has(k), k).toBe(true);
    }
    expect([...used].filter((k) => !have.has(k))).toEqual([]);
  });

  it('«إيقاف مؤقت» / «استئناف» read as the owner wrote them', () => {
    expect(get(ar, 'actions.hold')).toBe('إيقاف مؤقت');
    expect(get(ar, 'actions.release')).toBe('استئناف');
    expect(get(ar, 'hold.chip')).toBe('موقوف مؤقتًا');
    for (const lang of [ar, en]) {
      expect(String(get(lang, 'hold.by'))).toContain('{{by}}');
      expect(String(get(lang, 'hold.by'))).toContain('{{when}}');
      expect(String(get(lang, 'hold.at'))).toContain('{{when}}');
    }
  });
});
