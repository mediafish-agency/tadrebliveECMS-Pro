import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KIND_ORDER, KIND_OS, ctaKey } from '../../apps/web/src/app/features/download/desktop-manifest';

/** The «تطبيق الكمبيوتر» page copy (apps/web/public/i18n/download/*.json) against the code and the desktop app it describes. */
const ROOT = resolve(__dirname, '../..');
type Tree = { [key: string]: string | Tree };
const load = (lang: string): Tree => JSON.parse(readFileSync(resolve(ROOT, `apps/web/public/i18n/download/${lang}.json`), 'utf8'));
const COPY = { ar: load('ar'), en: load('en') };

function keys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) => (typeof v === 'string' ? [prefix + k] : keys(v, `${prefix}${k}.`)));
}
function get(tree: Tree, key: string): string | undefined {
  const v = key.split('.').reduce<string | Tree | undefined>((node, k) => (typeof node === 'object' ? node[k] : undefined), tree);
  return typeof v === 'string' ? v : undefined;
}
/** bidi isolates (U+2068/U+2069) and no-break spaces wrap Latin runs in the Arabic copy */
const plain = (s: string | undefined) => (s ?? '').replace(/[⁦-⁩]/g, '').replace(/ /g, ' ');

describe('download page copy', () => {
  it('has the same keys in Arabic and English', () => {
    expect(keys(COPY.ar).sort()).toEqual(keys(COPY.en).sort());
  });

  it('has a big-button label for every installer kind', () => {
    for (const kind of KIND_ORDER) {
      const key = `cta.${ctaKey({ kind, os: KIND_OS[kind], name: 'x', url: '/downloads/x', bytes: 1, sha256: '' })}`;
      expect(get(COPY.ar, key), key).toBeTruthy();
      expect(get(COPY.en, key), key).toBeTruthy();
    }
    expect(plain(get(COPY.ar, 'cta.deb'))).toMatch(/أوبونتو\/ديبيان/);
    expect(get(COPY.en, 'cta.deb')).toMatch(/Ubuntu\/Debian/);
  });

  it('names OS, file type (+ architecture when known) and size in the «كل النسخ» screen-reader label', () => {
    for (const lang of ['ar', 'en'] as const) {
      const label = get(COPY[lang], 'all.download') ?? '';
      for (const param of ['{{os}}', '{{ext}}', '{{size}}']) expect(label, lang).toContain(param);
      const withArch = get(COPY[lang], 'all.downloadArch') ?? '';
      for (const param of ['{{os}}', '{{ext}}', '{{arch}}', '{{size}}']) expect(withArch, lang).toContain(param);
    }
  });

  it('gives the «switch center» shortcut the desktop menu really has, on every OS', () => {
    const menu = readFileSync(resolve(ROOT, 'apps/desktop/src-tauri/src/menu.rs'), 'utf8');
    const accel = /with_id\(SWITCH,[^)]*\)\.accelerator\("CmdOrCtrl\+([^"]+)"\)/.exec(menu)?.[1];
    expect(accel).toBe('Shift+O');
    for (const lang of ['ar', 'en'] as const) {
      const tip = plain(get(COPY[lang], 'how.switch'));
      expect(tip, lang).toContain(`Ctrl+${accel}`);
      expect(tip, lang).toContain(`Cmd+${accel}`);
      // the item lives in «File» on Windows/Linux but in the app menu on macOS: no menu path in the tip
      expect(tip, lang).not.toMatch(/الملف ←|File →/);
    }
  });

  it('tells Linux users the AppImage needs FUSE 2', () => {
    for (const lang of ['ar', 'en'] as const) {
      expect(plain(get(COPY[lang], 'install.linux.fuse')), lang).toMatch(/FUSE 2/);
      expect(plain(get(COPY[lang], 'install.linux.fuseOther')), lang).toMatch(/libfuse2\b/);
    }
  });
});
