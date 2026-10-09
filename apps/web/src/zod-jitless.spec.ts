import { describe, expect, it, vi } from 'vitest';

describe('zod runs jitless in the SPA (no `new Function` probe under the CSP)', () => {
  it('the flag set before zod loads is the config zod uses, and building / parsing an object schema evaluates no code', async () => {
    await import('./zod-jitless');
    const spy = vi.spyOn(globalThis, 'Function');
    const { z } = await import('zod');
    expect(z.config().jitless).toBe(true);
    const schema = z.object({ a: z.string(), b: z.number().optional() });
    expect(schema.parse({ a: 'x', b: 1 })).toEqual({ a: 'x', b: 1 });
    expect(schema.safeParse({ a: 1 }).success).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
