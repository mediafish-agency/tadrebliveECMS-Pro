/**
 * The bundle split of «التعلّم» (L-W1; docs/PHASE9-LMS-PLAN.md §12.5): the authoring stack (TipTap / ProseMirror,
 * ngx-tiptap, MathLive, the image cropper — shared/learning-editor/**) is staff-only and lazy; the portal's chunks never
 * include it. Checked on the import graph (static AND dynamic imports, followed transitively through every relative
 * import): from every file of features/portal/** and of shared/learning-content/** no path reaches the editor or one of
 * those packages. KaTeX reaches the content kit only through a dynamic import (its own chunk, loaded with the first
 * formula); MathLive only through the editor's own dynamic import; the app's initial code imports none of it.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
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
