/**
 * The package's boundary (Phase 8, P8-C; docs/PHASE8-APPS-PLAN.md §3): `@ecms/client` is Angular code shared by the web
 * app and the «ECMS Pro» mobile app, so it imports only what both have — `@ecms/shared`, `@angular/core`,
 * `@angular/common/http`, `@angular/cdk/bidi`, `@jsverse/transloco` and `rxjs` — never Taiga, Ionic, Capacitor or a file
 * of either app (each app's singletons reach it through the ports: StaffSessionPort, PortalSessionPort, WakeLockPort,
 * FeedbackPort). Its portal modules import no staff code, as in the web (apps/web/src/app/portal-boundary.spec.ts).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));

function files(dir: string, specs: boolean): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p, specs);
    return p.endsWith('.ts') && p.endsWith('.spec.ts') === specs ? [p] : [];
  });
}

/** Every module specifier a file imports or re-exports (static and dynamic). */
const importsOf = (src: string): string[] => [...src.matchAll(/(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*)['"]([^'"\n]+)['"]/g)].map((m) => m[1]!);

const PACKAGES = /^(?:@ecms\/shared|@angular\/core|@angular\/common\/http|@angular\/cdk\/bidi|@jsverse\/transloco|rxjs)$/;
/** the specs also run under vitest in node (JIT through @angular/compiler, the web's translation files through node:fs) */
const SPEC_PACKAGES = /^(?:vitest|@angular\/compiler|node:[a-z/]+)$/;

describe('@ecms/client\'s boundary', () => {
  it('imports only the shared packages, and nothing outside packages/client/src', () => {
    const hits: string[] = [];
    for (const specs of [false, true]) {
      for (const f of files(SRC, specs)) {
        if (f === fileURLToPath(import.meta.url)) continue; // this file's sanity samples
        for (const spec of importsOf(readFileSync(f, 'utf8'))) {
          const where = `${relative(SRC, f)}: ${spec}`;
          if (spec.startsWith('.')) {
            if (relative(SRC, resolve(dirname(f), spec)).startsWith('..')) hits.push(where);
          } else if (!PACKAGES.test(spec) && !(specs && SPEC_PACKAGES.test(spec))) hits.push(where);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('the portal\'s modules import no staff code', () => {
    const hits: string[] = [];
    for (const f of files(join(SRC, 'portal'), false)) {
      for (const spec of importsOf(readFileSync(f, 'utf8'))) {
        if (!spec.startsWith('.')) continue;
        const target = relative(SRC, resolve(dirname(f), spec)).replaceAll('\\', '/');
        if (!/^(?:portal|i18n|format|tour)\//.test(target)) hits.push(`${relative(SRC, f)}: ${spec}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('the rules catch a stray import (sanity)', () => {
    expect(PACKAGES.test('@taiga-ui/core')).toBe(false);
    expect(PACKAGES.test('@ionic/angular')).toBe(false);
    expect(relative(SRC, resolve(join(SRC, 'pos'), '../../../../apps/web/src/app/core/auth/auth.service')).startsWith('..')).toBe(true);
    expect(importsOf("import { a } from './x';\nexport { b } from '../y';\nimport './z';\nconst m = import('w');")).toEqual(['./x', '../y', './z', 'w']);
  });
});
