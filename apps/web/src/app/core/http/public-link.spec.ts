import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { isSessionFreePath } from './public-link';

describe('isSessionFreePath: pages that never restore a session', () => {
  it('the public signup wizard (platform host), at the root and under /admin', () => {
    for (const p of ['/signup', '/signup/', '/signup/anything', '/admin/signup']) expect(isSessionFreePath(p), p).toBe(true);
  });

  it('R0’s public links stay session-free at the root and under /admin', () => {
    for (const p of ['/r/abc', '/s/abc', '/admin/r/abc', '/admin/s/abc']) expect(isSessionFreePath(p), p).toBe(true);
  });

  it('look-alikes and the staff pages restore the session', () => {
    for (const p of ['/signups', '/signupx', '/m/signup', '/admin/m/signup', '/subscription', '/admin/subscription', '/login', '/admin/login', '/']) {
      expect(isSessionFreePath(p), p).toBe(false);
    }
  });
});
