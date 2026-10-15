/**
 * Q4 · 7 — redactPath() (core/http/request-log.ts) never lets a portal login-link token into a log line: the token
 * parameter `t` in a query or a fragment, any case, among other parameters, absolute URLs, under /admin, repeated.
 * Q4-B2 (fixed in the final follow-up): a link whose `#` or `=` was percent-encoded on the way (some messaging apps and
 * link wrappers do that) reaches a server as `/portal/login%23t=<token>` — redactPath matches the encoded spellings
 * too (`%23` `%3F` `%26` `%3B` before the name, `%74` / `%54` for `t`, `%3D` for `=`, once more encoded as `%25…`), and
 * Caddy never logs /portal/login (deploy/caddy/common.caddy; scripts/test/caddy.spec.ts on a real Caddy).
 */
import { describe, expect, it } from 'vitest';
import { portalLoginUrl } from '@ecms/shared';
import { redactPath } from '../../../src/core/http/request-log.js';

const T = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdE'; // 43 base64url characters, as PORTAL_LINK_TOKEN_RE

describe('redactPath and the portal login link', () => {
  it('the literal spellings: #t= and ?t= (and &, ;), any case, absolute, under /admin, repeated', () => {
    const cases = [
      `/portal/login#t=${T}`, `/portal/login?t=${T}`, `/portal/login?x=1&t=${T}`, `/portal/login;t=${T}`, `/portal/login#T=${T}`, `/portal/login?T=${T}`,
      `/portal/login?t=${T}#t=${T}`, `/portal/login?x=1#t=${T}&y=2`, `/admin/portal/login#t=${T}`, portalLoginUrl('https://demo.ecms.tadreb.live', T),
      `/api/portal/auth/link?t=${T}`, `/portal/login?lang=en&t=${T}&utm=wa`,
    ];
    for (const c of cases) {
      const out = redactPath(c);
      expect(out, c).not.toContain(T);
      expect(out, c).toMatch(/t=:token/i);
    }
    // nothing else is touched
    expect(redactPath('/portal/s/12?tab=marks')).toBe('/portal/s/12?tab=marks');
    expect(redactPath('/api/portal/student/12/attendance?page=2')).toBe('/api/portal/student/12/attendance?page=2');
  });

  it('Q4-B2: the percent-encoded spellings of the fragment / parameter (%23t=, t%3D, %74=, %3F, %26) are redacted too', () => {
    const cases = [
      `/portal/login%23t=${T}`, `/portal/login?t%3D${T}`, `/portal/login#%74=${T}`, `/portal/login%3Ft%3D${T}`, `/portal/login%3ft%3d${T}`,
      `/portal/login?x=1%26t=${T}`, `/portal/login%23x=1%26t%3D${T}`, `/portal/login%3B%54%3D${T}`, `/portal/login%2523t%253D${T}`,
      `/portal/login%23%74%3D${T}`, `/api/portal/auth/link?token%3D${T}`, `https://demo.ecms.tadreb.live/portal/login%23t=${T}`,
    ];
    for (const c of cases) {
      const out = redactPath(c);
      expect(out, c).not.toContain(T);
      expect(out, c).toMatch(/:token$/);
    }
    // the value stops at the next (encoded) separator: what follows stays readable
    expect(redactPath(`/portal/login?t%3D${T}%26lang=en`)).toBe('/portal/login?t%3D:token%26lang=en');
    // look-alikes are kept: other names, `t` inside a word, an encoded character that is no separator
    for (const c of ['/portal/login?tab%3Dmarks', '/portal/s/12%3Ftab=marks', '/api/portal/student/12?at%3D5', '/portal/login%20t=abc']) expect(redactPath(c), c).toBe(c);
  });
});
