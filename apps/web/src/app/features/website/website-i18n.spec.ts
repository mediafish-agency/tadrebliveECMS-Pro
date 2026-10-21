import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n/website');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

/** Every literal 'website.<key>' of the builder's code and templates (dynamic keys are listed with their known suffixes). */
function usedKeys(): Set<string> {
  const out = new Set<string>();
  const files = readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
  for (const f of files) {
    const text = readFileSync(join(HERE, f), 'utf8');
    for (const m of text.matchAll(/'website\.([a-zA-Z0-9_.-]+)'/g)) if (!/[._]$/.test(m[1]!)) out.add(m[1]!);
  }
  return out;
}

describe('the website i18n scope', () => {
  const ar = load('ar');
  const en = load('en');

  it('Arabic and English hold the same keys', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
  });

  it('every key the builder names exists', () => {
    const have = new Set(keys(ar));
    const dynamic = [
      ...['overview', 'theme', 'pages', 'teachers', 'groups', 'settings', 'inquiries'].flatMap((k) => [`nav.${k}`, `navHint.${k}`]),
      ...['off', 'unpublished', 'live', 'stopped'].flatMap((k) => [`state.${k}`, `stateHint.${k}`]),
      ...['on-primary', 'primary-surface', 'accent-surface', 'on-accent'].map((k) => `theme.contrast.${k}`),
      ...['primary', 'accent'].map((k) => `theme.${k}`),
      ...['inherit', 'show', 'hide'].map((k) => `groups.fee_${k}`),
      ...['facebook', 'instagram', 'youtube', 'tiktok', 'x'].map((k) => `settings.social.${k}`),
      ...['suspended', 'locked'].map((k) => `availability.${k}`),
      ...['consent_missing', 'site_payload_too_large'].map((k) => `editor.issue.${k}`),
      // item 20 (learn-trims.ts): the notice's lines and names
      ...['courses_cap', 'bytes', 'previews_cap', 'preview_bytes', 'lessons_cap', 'course', 'previewOf', 'lessonsOf', 'more'].map((k) => `overview.learnTrimmed.${k}`),
    ];
    const missing = [...usedKeys(), ...dynamic].filter((k) => !have.has(k));
    expect(missing).toEqual([]);
  });

  it('the Phase 3 glossary terms (docs/ARABIC-STYLE.md)', () => {
    const text = JSON.stringify(ar);
    for (const term of ['الموقع الإلكتروني', 'تفعيل الموقع', 'طلبات الالتحاق', 'تسجيل طالب جديد بهذه البيانات', 'تعيينه نطاقًا أساسيًا للموقع', 'موقع مبدئي', 'رقم واتساب']) {
      expect(text).toContain(term);
    }
    for (const avoid of ['السايت', 'الويب سايت', 'الثيم', 'الليدز', 'السنتر', 'الموبايل', 'الجوال']) expect(text).not.toContain(avoid);
  });
});
