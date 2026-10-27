/**
 * The wiped-center hooks (core/tenancy/tenant-wiped.ts) and forgetTenantEverywhere (platform/wipe/forget.ts;
 * center-wipe.ts): the hooks run in order, a failing one is logged and the others still run, a removal and a
 * re-registration behave; the modules that keep per-center memory register theirs when loaded (learning embeds, the
 * video worker's records, the push and WhatsApp wake-ups, today's sessions) and forget the center (the embeds' domains
 * are read again); forgetTenantEverywhere clears the resolver for the center and its hosts and runs the hooks.
 */
import '../../core/test-env.js';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { embedBlockedHosts, setEmbedDomainsReadForTests } from '../../../src/learning/authoring/embeds.js';
import '../../../src/learning/video/centers.js';
import '../../../src/modules/push/push-wake.js';
import '../../../src/whatsapp/core/wa-wake.js';
import '../../../src/modules/groups/sessions.js';
import { onTenantWiped, tenantWiped, tenantWipedHooks } from '../../../src/core/tenancy/tenant-wiped.js';
import { forgetTenantEverywhere } from '../../../src/platform/wipe/forget.js';

const T = { id: 9_101, slug: 'gone', dbName: 'ecms_t_gone' };

afterAll(() => setEmbedDomainsReadForTests(null));

describe('onTenantWiped', () => {
  it('runs the hooks in order; a failing one is logged and the others run; removal and replacement', () => {
    const seen: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const offA = onTenantWiped('t-a', (t) => seen.push(`a${t.id}`));
    const offB = onTenantWiped('t-b', () => {
      throw new Error('boom');
    });
    const offC = onTenantWiped('t-c', (t) => seen.push(`c${t.id}`));
    expect(tenantWiped(T)).toEqual(['t-b']);
    expect(seen).toEqual(['a9101', 'c9101']);
    expect(warn.mock.calls.some(([line]) => String(line).includes('"hook":"t-b"'))).toBe(true);
    offB();
    onTenantWiped('t-c', (t) => seen.push(`c2-${t.id}`));
    offC(); // the replaced hook's removal leaves the new one
    seen.length = 0;
    expect(tenantWiped(T)).toEqual([]);
    expect(seen).toEqual(['a9101', 'c2-9101']);
    offA();
    for (const n of ['t-a', 't-b']) expect(tenantWipedHooks()).not.toContain(n);
    warn.mockRestore();
  });

  it('the modules with per-center memory register theirs', () => {
    expect(tenantWipedHooks()).toEqual(expect.arrayContaining(['learning-embeds', 'video-centers', 'push-wake', 'wa-wake', 'sessions-today']));
  });

  it('a wiped center’s embed domains are read again', async () => {
    let reads = 0;
    setEmbedDomainsReadForTests(async () => {
      reads++;
      return ['old.example'];
    });
    await embedBlockedHosts(T.id);
    await embedBlockedHosts(T.id);
    expect(reads).toBe(1);
    tenantWiped(T);
    await embedBlockedHosts(T.id);
    expect(reads).toBe(2);
  });

  it('forgetTenantEverywhere: the resolver (the center and its hosts) and the hooks', () => {
    const resolver = { invalidateTenant: vi.fn(), invalidateHost: vi.fn() };
    const hook = vi.fn();
    const off = onTenantWiped('t-forget', hook);
    forgetTenantEverywhere(resolver, T, ['gone.ecms.localhost', 'gone.example']);
    expect(resolver.invalidateTenant).toHaveBeenCalledWith(T.id);
    expect(resolver.invalidateHost.mock.calls.map((c) => c[0])).toEqual(['gone.ecms.localhost', 'gone.example']);
    expect(hook).toHaveBeenCalledWith(T);
    off();
  });
});
