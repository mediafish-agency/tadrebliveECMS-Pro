/**
 * The model registry is in the web app's INITIAL bundle (the shell's menu, the engine's lists): no module it imports at
 * run time may hold a top-level zod schema, or zod (~425 kB raw / 77 kB transferred) joins the initial bundle with it —
 * the Phase 10 integration met exactly that (registry/platform.ts → limits.ts; fixed by limit-keys.ts). This walks the
 * registry's run-time imports, transitively, and checks that none of them imports zod.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

/** The run-time (non `import type`) relative imports of a source file, as source paths. */
function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gms)) {
    const spec = m[1]!;
    if (spec.startsWith('.')) out.push(join(dirname(file), spec.replace(/\.js$/, '.ts')));
    else out.push(spec);
  }
  for (const m of text.matchAll(/^\s*export\s+(?!type\b)[^;]*?from\s+'([^']+)'/gms)) {
    const spec = m[1]!;
    if (spec.startsWith('.')) out.push(join(dirname(file), spec.replace(/\.js$/, '.ts')));
  }
  return out;
}

describe('the registry stays zod-free (the web app\'s initial bundle)', () => {
  it('no module the registry imports at run time imports zod', () => {
    const seen = new Set<string>();
    const zod: string[] = [];
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const dep of imports(file)) {
        if (dep === 'zod' || dep.startsWith('zod/')) zod.push(file.slice(SRC.length + 1));
        else if (dep.endsWith('.ts')) walk(dep);
      }
    };
    walk(join(SRC, 'registry/index.ts'));
    expect(seen.size).toBeGreaterThan(5);
    expect(zod).toEqual([]);
  });
});
