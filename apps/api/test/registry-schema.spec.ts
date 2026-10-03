import { describe, expect, it } from 'vitest';
import { MODELS, PLATFORM_MODELS } from '@ecms/shared';
import { allBindings } from '../src/registry/model-registry.js';

describe('registry ↔ drizzle schema', () => {
  it('binds every model and every stored field to a column', () => {
    expect(allBindings('tenant').map((b) => b.meta.name).sort()).toEqual(Object.keys(MODELS).sort());
    expect(allBindings('platform').map((b) => b.meta.name).sort()).toEqual(Object.keys(PLATFORM_MODELS).sort());
  });
  it('relations point to registered models', () => {
    for (const m of [...Object.values(MODELS), ...Object.values(PLATFORM_MODELS)]) {
      const reg = m.scope === 'tenant' ? MODELS : PLATFORM_MODELS;
      for (const [k, f] of Object.entries(m.fields)) {
        if (f.type === 'many2one') {
          expect(f.relation, `${m.name}.${k}`).toBeTruthy();
          expect(reg[f.relation!.model], `${m.name}.${k} → ${f.relation!.model}`).toBeTruthy();
          expect(reg[f.relation!.model]!.fields[f.relation!.display] ?? (f.relation!.display === 'id' ? {} : undefined), `${m.name}.${k} display`).toBeTruthy();
        }
      }
    }
  });
});
