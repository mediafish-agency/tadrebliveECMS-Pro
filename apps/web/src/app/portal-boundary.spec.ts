/**
 * The portal's boundary in the SPA (Phase 4, p4-0; docs/CONTRACTS.md «Phase 4 (portal) — step 0»): `/portal` is a lazy
 * route of its own, above the paywall and outside every staff shell, and its code (features/portal/**, W6's) never
 * imports staff code — the engine, the staff layout, the staff session, another feature — so opening a login link
 * never loads a staff chunk and never runs a staff session (SESSION_FREE_PATH).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('.', import.meta.url));
const PORTAL = join(APP, 'features/portal');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

/** Every module specifier a file imports (static and dynamic). */
const importsOf = (src: string): string[] => [...src.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);

describe('the portal\'s boundary', () => {
  it('features/portal imports no staff code', () => {
    /** app-relative folders the portal never reaches: the engine, the staff layout / session / API client, other features */
    const banned = [/^engine\//, /^core\/(?:layout|auth|notifications|api|prefs)\//, /^features\/(?!portal\/)/, /^shared\/site-editor\//];
    const hits: string[] = [];
    for (const f of files(PORTAL)) {
      for (const spec of importsOf(readFileSync(f, 'utf8'))) {
        if (!spec.startsWith('.')) continue;
        const target = relative(APP, resolve(dirname(f), spec)).replaceAll('\\', '/');
        if (banned.some((re) => re.test(target))) hits.push(`${relative(APP, f)}: ${spec}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('the rule catches a staff import (sanity)', () => {
    const target = relative(APP, resolve(join(PORTAL, 'pages'), '../../../engine/form/form-shell'));
    expect(/^engine\//.test(target)).toBe(true);
    expect(/^features\/(?!portal\/)/.test(relative(APP, resolve(PORTAL, '../marks/marks-api')))).toBe(true);
    expect(/^features\/(?!portal\/)/.test(relative(APP, resolve(join(PORTAL, 'pages'), '../portal-api')))).toBe(false);
  });

  it('/portal is a lazy route of its own, center hosts only, above the paywall and the staff shell', () => {
    const routes = readFileSync(join(APP, 'app.routes.ts'), 'utf8');
    const portal = routes.indexOf("path: 'portal'");
    expect(portal).toBeGreaterThan(0);
    expect(routes.slice(portal, routes.indexOf('\n', portal))).toMatch(/canMatch: \[centerHostOnly\], loadChildren: \(\) => import\('\.\/features\/portal\/portal\.routes'\)/);
    expect(portal).toBeLessThan(routes.indexOf('canMatch: [billingOnlyAccess]'));
    expect(portal).toBeLessThan(routes.indexOf("import('./core/layout/shell')"));
    // nothing of the portal (nor the staff's portal screens, nor the form extension registry) is imported statically by
    // the app's initial code
    // (portal-preload.ts starts the portal's chunks early on /portal/** — with dynamic imports only)
    for (const f of ['app.routes.ts', 'app.config.ts', 'app.ts', 'portal-preload.ts']) {
      expect(readFileSync(join(APP, f), 'utf8'), f).not.toMatch(/^import[^;]*(?:features\/portal|features\/portal-admin|features\/form-extensions|engine\/form\/form-extension)/m);
    }
  });
});
