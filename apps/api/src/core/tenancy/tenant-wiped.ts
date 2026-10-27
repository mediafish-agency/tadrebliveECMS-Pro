/**
 * The in-process memory of a WIPED center (center-wipe.ts; platform/wipe/forget.ts forgetTenantEverywhere): after a reset
 * rebuilds a center's database, or a delete archives it, nothing this process cached about it may survive — a domain
 * list, a tenant record, an opened content key, a timer that would wake a drain on the old database. The caches the wipe
 * engine can name directly are cleared there; the others register here, next to their own state, so a new cache never
 * needs a change in the engine:
 *   onTenantWiped('embeds', (t) => domainCache.delete(t.id));
 * tenantWiped(t) runs every hook (synchronously, in registration order); a hook that throws is logged and the others run.
 */
import type { TenantRecord } from '../../db/types.js';

export type WipedTenant = Pick<TenantRecord, 'id' | 'slug' | 'dbName'>;
export type TenantWipedHook = (t: WipedTenant) => void;

const hooks = new Map<string, TenantWipedHook>();

/** Register (or replace) a named hook; returns its removal. */
export function onTenantWiped(name: string, hook: TenantWipedHook): () => void {
  hooks.set(name, hook);
  return () => {
    if (hooks.get(name) === hook) hooks.delete(name);
  };
}

/** Run every hook for `t`; the names of the hooks that failed. */
export function tenantWiped(t: WipedTenant): string[] {
  const failed: string[] = [];
  for (const [name, hook] of hooks) {
    try {
      hook(t);
    } catch (e) {
      failed.push(name);
      console.warn(JSON.stringify({ level: 'warn', msg: 'tenant wiped hook failed', hook: name, tenantId: t.id, err: e instanceof Error ? e.message : String(e) }));
    }
  }
  return failed;
}

/** The registered hook names (tests, diagnostics). */
export const tenantWipedHooks = (): string[] => [...hooks.keys()];
