import { describe, expect, it } from 'vitest';
import { portalNext } from './learn-next';

describe('/portal/login?next= (where a sign-in continues)', () => {
  it('follows a path inside the portal', () => {
    expect(portalNext('/portal/learn')).toBe('/portal/learn');
    expect(portalNext('/portal')).toBe('/portal');
    expect(portalNext('/portal/learn/s/12/c/3')).toBe('/portal/learn/s/12/c/3');
    expect(portalNext('/portal/s/4?tab=learning')).toBe('/portal/s/4?tab=learning');
  });

  it('ignores every open-redirect attempt and anything outside /portal', () => {
    for (const bad of [
      'https://evil.example/portal/learn',
      '//evil.example/portal',
      '/\\evil.example',
      '/portal/\\\\evil.example',
      '\\\\evil.example/portal',
      'javascript:alert(1)',
      ' /portal/learn',
      '/portal//evil.example',
      '/portal/../admin',
      '/portal/%2e%2e/admin',
      '/portal/%2F%2Fevil.example',
      '/portal%2f..%2fadmin',
      '/portalx',
      '/portal-admin',
      '/admin',
      '/',
      '',
      '/portal/learn\n',
      '/portal/login',
      '/portal/login?next=/portal/learn',
      `/portal/${'a'.repeat(600)}`,
    ]) {
      expect(portalNext(bad), bad).toBeNull();
    }
    expect(portalNext(null)).toBeNull();
    expect(portalNext(undefined)).toBeNull();
  });
});
