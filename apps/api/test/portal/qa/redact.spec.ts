/**
 * Q4 · 7 — redactPath() (core/http/request-log.ts) never lets a portal login-link token into a log line: the token
 * parameter `t` in a query or a fragment, any case, among other parameters, absolute URLs, under /admin, repeated.
 * Q4-B2 (open): a link whose `#` or `=` was percent-encoded on the way (some messaging apps and link wrappers do that)
 * reaches a server as `/portal/login%23t=<token>` — redactPath keeps it (and Caddy logs /portal paths); expected to
 * fail until both match the encoded spellings.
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

  it.fails('Q4-B2: the percent-encoded spellings of the fragment / parameter (%23t=, t%3D, %74=) are redacted too', () => {
    for (const c of [`/portal/login%23t=${T}`, `/portal/login?t%3D${T}`, `/portal/login#%74=${T}`, `/portal/login%3Ft%3D${T}`]) expect(redactPath(c), c).not.toContain(T);
  });
});
