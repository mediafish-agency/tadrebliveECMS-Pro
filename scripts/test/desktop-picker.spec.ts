/**
 * The desktop app's texts and its security seams, from the source (P8-D, 0.2.0):
 *  - the picker's strings (apps/desktop/ui/strings.js): the same keys in Arabic and English, a text for every error code
 *    the shell returns (center.rs ErrorCode), every `data-i18n` key of index.html defined;
 *  - Egyptian Modern Standard Arabic (docs/ARABIC-STYLE.md) in the picker, the native menu and the update prompts —
 *    the clear colloquial words and the glossary's «Avoid» terms (the web's Arabic lint does not read apps/desktop);
 *  - never «Odoo» in a text a person reads;
 *  - no script in center pages: the capability grants the app commands only to the bundled pages (windows `main` and `station`),
 *    with no `remote` block, and nothing evaluates script in a page; no plugin that injects a script into every webview (tauri-plugin-dialog overrides alert/confirm).
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// a plain browser ES module with no DOM access at load: importable as is
import { STRINGS } from '../../apps/desktop/ui/strings.js';

const ROOT = resolve(__dirname, '../..');
const DESKTOP = join(ROOT, 'apps/desktop');
const read = (p: string) => readFileSync(join(DESKTOP, p), 'utf8');

type Tree = { [k: string]: string | Tree };
const keys = (t: Tree, prefix = ''): string[] =>
  Object.entries(t).flatMap(([k, v]) => (typeof v === 'string' ? [prefix + k] : keys(v, `${prefix}${k}.`)));
const values = (t: Tree): string[] => Object.values(t).flatMap((v) => (typeof v === 'string' ? [v] : values(v)));

/** The `pub enum <name> { … }` variants of a Rust file, snake_cased as serde writes them. */
function rustVariants(source: string, name: string): string[] {
  const body = new RegExp(`pub enum ${name} \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1] ?? '';
  return [...body.matchAll(/^\s{4}([A-Z][A-Za-z]*),?$/gm)].map((m) => m[1]!.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase()));
}

/** The Arabic labels of a Rust `const AR: Labels = Labels { … };` block. */
function rustArabic(source: string): string[] {
  const body = /const AR: Labels = Labels \{([\s\S]*?)\n\};/.exec(source)?.[1] ?? '';
  return [...body.matchAll(/:\s*"([^"]*)"/g)].map((m) => m[1]!);
}

const AR_LETTER = '\\u0600-\\u06FF';
/** docs/ARABIC-STYLE.md §1 (colloquial → formal) and the glossary's «Avoid» column: whole words, with or without و ف ب ل ك. */
const COLLOQUIAL = ['مش', 'ده', 'دي', 'دول', 'اللي', 'عايز', 'لسه', 'إيه', 'فين', 'كده', 'دلوقتي', 'النهارده', 'تاني', 'تانية', 'عشان', 'علشان', 'مفيش', 'خلاص', 'كمان', 'إزاي', 'زي', 'بتاع', 'هيتم', 'هيفتح', 'بيتم', 'بنتأكد', 'بنفتح', 'اختار', 'دوس', 'شيل'];
const AVOID = ['سنتر', 'السنتر', 'السناتر', 'سناتر', 'الموبايل', 'موبايل', 'السيرفر', 'السيستم', 'النت', 'الباسورد', 'اللينك'];
const bad = (text: string): string[] =>
  [...COLLOQUIAL, ...AVOID].filter((w) => new RegExp(`(?<![${AR_LETTER}])(?:[وفبلك]?)${w}(?![${AR_LETTER}])`, 'u').test(text));

describe('the picker\'s strings', () => {
  it('have the same keys in Arabic and English', () => {
    expect(keys(STRINGS.ar as Tree).sort()).toEqual(keys(STRINGS.en as Tree).sort());
  });

  it('explain every error code the shell returns, and the picker\'s own generic one', () => {
    const codes = rustVariants(read('src-tauri/src/center.rs'), 'ErrorCode');
    expect(codes).toEqual(expect.arrayContaining(['invalid', 'not_found', 'not_verified', 'no_students']));
    for (const lang of ['ar', 'en'] as const) {
      expect(Object.keys(STRINGS[lang].errors).sort(), lang).toEqual([...codes, 'generic'].sort());
    }
  });

  it('define every data-i18n key of the page', () => {
    const html = read('ui/index.html');
    const used = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]!);
    const attrs = [...html.matchAll(/data-i18n-attr="[^:"]+:([^"]+)"/g)].map((m) => m[1]!);
    expect(used).toEqual(expect.arrayContaining(['open', 'students', 'studentsHint']));
    for (const k of [...used, ...attrs]) {
      expect(STRINGS.ar, k).toHaveProperty(k);
      expect(STRINGS.en, k).toHaveProperty(k);
    }
    // the app.js keys used through t('…')
    for (const k of [...read('ui/app.js').matchAll(/\bt\('([a-zA-Z.]+)'/g)].map((m) => m[1]!)) {
      expect(keys(STRINGS.ar as Tree), k).toContain(k);
    }
  });

  it('say plainly that approval gates nothing online in this release', () => {
    expect(STRINGS.ar.approveNote).toContain('لا تمنع الموافقة أحدًا من العمل');
    expect(STRINGS.en.approveNote).toContain('stops nobody from working');
  });

  it('name the console «لوحة تحكم المنصة» and the students\' entry «دخول الطلاب»', () => {
    expect(STRINGS.ar.platform).toBe('لوحة تحكم المنصة');
    expect(STRINGS.ar.students).toBe('دخول الطلاب');
    expect(STRINGS.en.students).toBe('Students sign-in');
  });
});

describe('Egyptian MSA and «mediafish» in every text of the desktop app', () => {
  const texts = {
    'ui/strings.js (ar)': values(STRINGS.ar as Tree),
    'src-tauri/src/menu.rs (AR)': rustArabic(read('src-tauri/src/menu.rs')),
    'src-tauri/src/update.rs (AR)': rustArabic(read('src-tauri/src/update.rs')),
  };

  it('finds the texts it checks', () => {
    expect(texts['src-tauri/src/menu.rs (AR)']).toContain('تغيير المركز');
    expect(texts['src-tauri/src/update.rs (AR)']).toContain('تم تنزيل الإصدار \\u{2068}{v}\\u{2069}. إعادة التشغيل الآن؟');
    expect(texts['src-tauri/src/update.rs (AR)']).toContain('لاحقًا');
    expect(texts['src-tauri/src/menu.rs (AR)']).toContain('التحقق من التحديثات');
    expect(texts['src-tauri/src/menu.rs (AR)']).toContain('شاشة الاستقبال');
  });

  it('has no colloquial word and no avoided term', () => {
    const found = Object.entries(texts).flatMap(([file, list]) => list.flatMap((t) => bad(t).map((w) => `${file}: «${w}» in «${t}»`)));
    expect(found).toEqual([]);
  });

  it('never says Odoo', () => {
    const all = [...values(STRINGS.ar as Tree), ...values(STRINGS.en as Tree), read('ui/index.html'), read('src-tauri/src/menu.rs'), read('src-tauri/src/update.rs')];
    expect(all.filter((t) => /odoo/i.test(t))).toEqual([]);
  });
});

describe('no IPC and no script for center pages', () => {
  it('grants the app commands to the bundled pages only', () => {
    const cap = JSON.parse(read('src-tauri/capabilities/picker.json'));
    expect(cap).not.toHaveProperty('remote');
    expect(cap.local).toBe(true);
    expect(cap.windows).toEqual(['main', 'station']);
    expect(cap.webviews).toEqual(['main', 'station']);
    expect(cap.permissions).toEqual([
      'allow-startup', 'allow-check-center', 'allow-open-center', 'allow-forget-center', 'allow-check-tag', 'allow-tag-done', 'allow-approve-pc', 'allow-skip-approval',
      'allow-station-info', 'allow-set-printer', 'allow-set-autostart', 'allow-test-print', 'allow-update-now',
    ]);
    expect(JSON.parse(read('src-tauri/tauri.conf.json')).app.security.capabilities).toEqual(['picker']);
  });

  it('keeps the bundled pages\' CSP: no inline script, and inline styles only as the reception page needs them', () => {
    const security = JSON.parse(read('src-tauri/tauri.conf.json')).app.security;
    expect(security.csp['script-src']).toBe("'self'");
    expect(security.csp['style-src']).toBe("'self' 'unsafe-inline'");
    expect(security.csp['connect-src']).toBe('ipc: http://ipc.localhost');
    expect(security.freezePrototype).toBe(true);
    // Tauri adds a nonce to style-src for each <style> in a bundled page, and a browser then ignores 'unsafe-inline': no page may have one
    expect(security).not.toHaveProperty('dangerousDisableAssetCspModification');
    expect(read('ui/index.html')).not.toMatch(/<style\b/);
    expect(read('../web/src/offline/index.offline.html')).not.toMatch(/<style\b/);
  });

  it('loads no plugin that injects a script into every webview', () => {
    const cargo = read('src-tauri/Cargo.toml');
    expect(cargo).not.toMatch(/^tauri-plugin-dialog\b/m);
    const lib = read('src-tauri/src/lib.rs');
    expect(lib).toContain('tauri_plugin_opener::Builder::new().open_js_links_on_click(false)');
    expect(lib).not.toContain('tauri_plugin_dialog');
    expect([...lib.matchAll(/\.plugin\(\s*(tauri_plugin_[a-z_]+)/g)].map((m) => m[1])).toEqual([
      'tauri_plugin_single_instance', 'tauri_plugin_store', 'tauri_plugin_window_state', 'tauri_plugin_opener', 'tauri_plugin_updater',
    ]);
  });

  it('never runs a script in a page, and the shell\'s windows share one set of browser switches', () => {
    for (const file of ['lib.rs', 'print.rs', 'update.rs', 'win.rs']) {
      const src = read(`src-tauri/src/${file}`);
      expect(src, file).not.toMatch(/\.eval\(|ExecuteScript|AddScriptToExecuteOnDocumentCreated|initialization_script/);
    }
    const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
    const args = conf.app.windows[0].additionalBrowserArgs as string;
    expect(read('src-tauri/src/lib.rs')).toContain(`BROWSER_ARGS: &str = "${args}"`);
  });

  it('builds Windows with the installer hook, the embedded WebView2 bootstrapper and both installer languages', () => {
    const win = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.windows;
    expect(win.nsis.installerHooks).toBe('windows/hooks.nsh');
    expect(win.nsis.languages).toEqual(['Arabic', 'English']);
    // the language follows Windows: a language box would stop a passive update on a PC installed silently (spike, README)
    expect(win.nsis.displayLanguageSelector).toBe(false);
    expect(win.webviewInstallMode).toEqual({ type: 'embedBootstrapper', silent: true });
    expect(read('src-tauri/windows/hooks.nsh')).toContain('$UpdateMode <> 1');
  });

  it('keeps the Phase 9 protected path prefix in protect.rs', () => {
    expect(read('src-tauri/src/protect.rs')).toContain(`pub const PROTECTED_PATH_PREFIXES: &[&str] = &["/portal/learn/play/"];`);
  });
});
