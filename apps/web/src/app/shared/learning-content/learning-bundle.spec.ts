/**
 * The bundle split of «التعلّم» (L-W1; docs/PHASE9-LMS-PLAN.md §12.5): the authoring stack (TipTap / ProseMirror,
 * ngx-tiptap, MathLive, the image cropper — shared/learning-editor/**) is staff-only and lazy; the portal's chunks never
 * include it. Checked on the import graph (static AND dynamic imports, followed transitively through every relative
 * import): from every file of features/portal/** and of shared/learning-content/** no path reaches the editor or one of
 * those packages. KaTeX reaches the content kit only through a dynamic import (its own chunk, loaded with the first
 * formula); MathLive only through the editor's own dynamic import; the app's initial code imports none of it.
 *
 * The same rules on a PRODUCTION BUILD (opt-in, so a stale build never passes silently): build with
 *   (cd apps/web && npx ng build --stats-json)   then   LRN_BUNDLE_STATS=apps/web/dist/web/browser-stats.json npx vitest run …
 * — the initial chunks (static imports from main) hold no learning code, no KaTeX and no authoring package; the portal's
 * chunks (static imports from every chunk whose entry is a features/portal/** file) hold no authoring package and no
 * editor; KaTeX and MathLive sit in chunks of their own.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../..', import.meta.url));
const rel = (f: string): string => relative(APP, f).replaceAll('\\', '/');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') && !p.endsWith('.testing.ts') ? [p] : [];
  });
}

/** Every module specifier of a file, static or dynamic (`import x from`, `export … from`, `import('…')`, `import '…'`). */
function importsOf(src: string): { spec: string; dynamic: boolean }[] {
  const out: { spec: string; dynamic: boolean }[] = [];
  for (const m of src.matchAll(/(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g)) out.push({ spec: m[1]!, dynamic: false });
  for (const m of src.matchAll(/(?:^|[\s;])import\s*['"]([^'"]+)['"]/g)) out.push({ spec: m[1]!, dynamic: false });
  for (const m of src.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push({ spec: m[1]!, dynamic: true });
  return out;
}

function resolveFile(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const c of [`${base}.ts`, join(base, 'index.ts'), base]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

/** The transitive closure from `roots`: every app file reached and every package specifier met (with who imports it). */
function closure(roots: string[]): { reached: Set<string>; packages: Map<string, string> } {
  const reached = new Set<string>();
  const packages = new Map<string, string>();
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (reached.has(f)) continue;
    reached.add(f);
    for (const { spec } of importsOf(readFileSync(f, 'utf8'))) {
      if (spec.startsWith('.')) {
        const target = resolveFile(f, spec);
        if (target && target.endsWith('.ts')) queue.push(target);
      } else if (!packages.has(spec)) {
        packages.set(spec, rel(f));
      }
    }
  }
  return { reached, packages };
}

/** Packages of the authoring stack (never in a portal chunk). */
const AUTHORING = /^(?:@tiptap\/|ngx-tiptap|mathlive|ngx-image-cropper|prosemirror-|@floating-ui\/)/;

describe('the «التعلّم» bundle split', () => {
  it('nothing reachable from features/portal/** touches the editor or the authoring packages', () => {
    const { reached, packages } = closure(files(join(APP, 'features/portal')));
    expect([...reached].map(rel).filter((f) => f.startsWith('shared/learning-editor/'))).toEqual([]);
    expect([...packages].filter(([p]) => AUTHORING.test(p)).map(([p, by]) => `${p} ← ${by}`)).toEqual([]);
  });

  it('nothing reachable from shared/learning-content/** touches the editor or the authoring packages', () => {
    const { reached, packages } = closure(files(join(APP, 'shared/learning-content')));
    expect([...reached].map(rel).filter((f) => f.startsWith('shared/learning-editor/'))).toEqual([]);
    expect([...packages].filter(([p]) => AUTHORING.test(p)).map(([p, by]) => `${p} ← ${by}`)).toEqual([]);
  });

  it('KaTeX enters the content kit only through a dynamic import (its own chunk, with the first formula)', () => {
    for (const f of files(join(APP, 'shared/learning-content'))) {
      for (const { spec, dynamic } of importsOf(readFileSync(f, 'utf8'))) {
        if (/^katex(?:\/|$)/.test(spec)) expect(dynamic, `${rel(f)}: ${spec}`).toBe(true);
      }
    }
  });

  it('MathLive is only ever a dynamic import, from the editor', () => {
    const hits: string[] = [];
    for (const f of files(APP)) {
      for (const { spec, dynamic } of importsOf(readFileSync(f, 'utf8'))) {
        if (/^mathlive(?:\/|$)/.test(spec) && (!dynamic || !rel(f).startsWith('shared/learning-editor/'))) hits.push(`${rel(f)}: ${spec}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('the app\'s initial code and the route tables import no learning screen, content kit or editor statically', () => {
    const initial = ['app.routes.ts', 'app.config.ts', 'app.ts', 'portal-preload.ts', 'features/learning/learning.routes.ts', 'features/learning/print/learning-print.routes.ts', 'features/portal/portal.routes.ts', 'features/portal/learn/learn.routes.ts', 'features/form-extensions.ts', 'core/layout/menu.ts', 'core/layout/sidebar.ts'];
    for (const f of initial) {
      const p = join(APP, f);
      if (!existsSync(p)) continue;
      for (const { spec, dynamic } of importsOf(readFileSync(p, 'utf8'))) {
        if (dynamic) continue;
        expect(spec, f).not.toMatch(/shared\/learning-(?:content|editor)|^@tiptap|^ngx-tiptap|^mathlive|^ngx-image-cropper|^katex/);
      }
    }
  });

  it('the walker sees through barrels, re-exports and dynamic imports (sanity)', () => {
    const fake = 'import { a } from "./x";\nexport { b } from "../y";\nimport "./z";\nconst m = await import(\'mathlive\');\nimport type { T } from "@tiptap/core";';
    expect(importsOf(fake)).toEqual([
      { spec: './x', dynamic: false }, { spec: '../y', dynamic: false }, { spec: '@tiptap/core', dynamic: false },
      { spec: './z', dynamic: false }, { spec: 'mathlive', dynamic: true },
    ]);
  });
});

interface Metafile {
  outputs: Record<string, { entryPoint?: string; imports: { path: string; kind: string }[]; inputs: Record<string, { bytesInOutput: number }> }>;
}

const STATS = process.env['LRN_BUNDLE_STATS'];

describe.runIf(!!STATS)('the «التعلّم» bundle split in the production build (LRN_BUNDLE_STATS)', () => {
  const meta = (): Metafile => JSON.parse(readFileSync(resolvePath(process.cwd(), STATS!), 'utf8')) as Metafile;
  /** the inputs of every chunk reached from `roots` through static imports */
  const inputsFrom = (m: Metafile, roots: string[]): string[] => {
    const seen = new Set<string>();
    const queue = [...roots];
    while (queue.length) {
      const o = queue.pop()!;
      if (seen.has(o) || !m.outputs[o]) continue;
      seen.add(o);
      for (const i of m.outputs[o].imports) if (i.kind === 'import-statement') queue.push(i.path);
    }
    return [...seen].flatMap((o) => Object.entries(m.outputs[o]!.inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k));
  };
  const AUTHORING_PATH = /node_modules\/(?:@tiptap|ngx-tiptap|mathlive|ngx-image-cropper|prosemirror-|@floating-ui)\/|shared\/learning-editor\//;

  it('the initial chunks hold no learning code, no KaTeX, no authoring package', () => {
    const m = meta();
    const main = Object.keys(m.outputs).find((k) => /(?:^|\/)main-[\w-]+\.js$/.test(k))!;
    const bad = inputsFrom(m, [main]).filter((i) => AUTHORING_PATH.test(i) || /node_modules\/katex\/|features\/learning\/|shared\/learning-content\/|features\/portal\/learn\//.test(i));
    expect(bad).toEqual([]);
  });

  it('the portal\'s chunks hold no authoring package and no editor', () => {
    const m = meta();
    const portalEntries = Object.entries(m.outputs).filter(([, o]) => o.entryPoint && /features\/portal\//.test(o.entryPoint)).map(([k]) => k);
    expect(portalEntries.length).toBeGreaterThan(3);
    expect(inputsFrom(m, portalEntries).filter((i) => AUTHORING_PATH.test(i))).toEqual([]);
  });

  it('KaTeX and MathLive are chunks of their own (dynamic imports)', () => {
    const m = meta();
    const holders = (re: RegExp) => Object.entries(m.outputs).filter(([, o]) => Object.keys(o.inputs).some((i) => re.test(i))).map(([k]) => k);
    expect(holders(/node_modules\/mathlive\//)).toHaveLength(1);
    expect(holders(/node_modules\/katex\/dist\/katex\.mjs/)).toHaveLength(1);
  });
});
