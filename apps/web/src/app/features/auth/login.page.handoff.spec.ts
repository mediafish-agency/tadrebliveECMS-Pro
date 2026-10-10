import { describe, expect, it, vi } from 'vitest';
import { HANDOFF_TOKEN_RE, loginPhone, takeHandoffFragment } from './login.page.handoff';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJoYW5kb2ZmOnQ6NyJ9.c2lnbmF0dXJlLXNpZ25hdHVyZS1zaWdu';

/** A browser location + history pair; `replaceState` rewrites the location the way the browser does. */
function browser(url: string) {
  const u = new URL(url);
  const loc = { hash: u.hash, pathname: u.pathname, search: u.search };
  const hist = {
    state: { navigationId: 1 },
    replaceState: vi.fn((_state: unknown, _title: string, next: string) => {
      const n = new URL(next, u.origin);
      Object.assign(loc, { hash: n.hash, pathname: n.pathname, search: n.search });
    }),
  };
  return { loc, hist, href: () => `${u.origin}${loc.pathname}${loc.search}${loc.hash}` };
}

describe('takeHandoffFragment: #handoff= is read and removed at once', () => {
  it('reads the token and the phone, and leaves no fragment in the address bar or the history entry', () => {
    const b = browser(`https://nour.ecms.tadreb.live/admin/login#handoff=${JWT}&phone=01012345678`);
    expect(takeHandoffFragment(b.loc, b.hist)).toEqual({ handoff: true, token: JWT, phone: '01012345678', lang: null });
    expect(b.hist.replaceState).toHaveBeenCalledTimes(1);
    // the same history entry (replace, not push), its state kept, the URL without the fragment
    expect(b.hist.replaceState).toHaveBeenCalledWith({ navigationId: 1 }, '', '/admin/login');
    expect(b.href()).toBe('https://nour.ecms.tadreb.live/admin/login');
    expect(b.href()).not.toContain(JWT);
  });

  it('keeps the query string (e.g. ?phone=) and works under the root base too', () => {
    const b = browser(`http://nour.ecms.localhost:4300/login?x=1#handoff=${JWT}`);
    expect(takeHandoffFragment(b.loc, b.hist)).toEqual({ handoff: true, token: JWT, phone: null, lang: null });
    expect(b.href()).toBe('http://nour.ecms.localhost:4300/login?x=1');
  });

  it('a fragment that cannot hold a token is still removed, and no token is returned', () => {
    for (const bad of ['', 'abc', 'a.b.c', `${JWT}<script>`, 'x'.repeat(5000)]) {
      const b = browser(`https://nour.ecms.tadreb.live/admin/login#handoff=${encodeURIComponent(bad)}`);
      expect(takeHandoffFragment(b.loc, b.hist), bad.slice(0, 20)).toMatchObject({ handoff: true, token: null });
      expect(b.loc.hash).toBe('');
    }
  });

  it('#phone= alone (no handoff could be issued): the number to prefill, no sign-in attempted, the fragment removed', () => {
    const b = browser('https://nour.ecms.tadreb.live/admin/login#phone=01012345678');
    expect(takeHandoffFragment(b.loc, b.hist)).toEqual({ handoff: false, token: null, phone: '01012345678', lang: null });
    expect(b.href()).toBe('https://nour.ecms.tadreb.live/admin/login');
  });

  it('no handoff fragment: nothing read, nothing changed', () => {
    for (const url of ['https://nour.ecms.tadreb.live/admin/login', 'https://nour.ecms.tadreb.live/admin/login#main', 'https://nour.ecms.tadreb.live/admin/login#']) {
      const b = browser(url);
      expect(takeHandoffFragment(b.loc, b.hist)).toBeNull();
      expect(b.hist.replaceState).not.toHaveBeenCalled();
    }
  });

  it('the signup wizard\'s language: ar / en only, removed with the rest', () => {
    const b = browser(`https://nour.ecms.tadreb.live/admin/login#handoff=${JWT}&phone=01012345678&lang=en`);
    expect(takeHandoffFragment(b.loc, b.hist)).toEqual({ handoff: true, token: JWT, phone: '01012345678', lang: 'en' });
    expect(b.href()).toBe('https://nour.ecms.tadreb.live/admin/login');
    const alone = browser('https://nour.ecms.tadreb.live/admin/login#lang=ar');
    expect(takeHandoffFragment(alone.loc, alone.hist)).toEqual({ handoff: false, token: null, phone: null, lang: 'ar' });
    expect(alone.loc.hash).toBe('');
    const other = browser(`https://nour.ecms.tadreb.live/admin/login#handoff=${JWT}&lang=fr`);
    expect(takeHandoffFragment(other.loc, other.hist)).toMatchObject({ handoff: true, lang: null });
  });

  it('an invalid phone in the fragment is ignored', () => {
    const b = browser(`https://nour.ecms.tadreb.live/admin/login#handoff=${JWT}&phone=123`);
    expect(takeHandoffFragment(b.loc, b.hist)).toEqual({ handoff: true, token: JWT, phone: null, lang: null });
  });

  it('HANDOFF_TOKEN_RE accepts a JWT shape only', () => {
    expect(HANDOFF_TOKEN_RE.test(JWT)).toBe(true);
    expect(HANDOFF_TOKEN_RE.test(`${JWT}.extra`)).toBe(false);
    expect(HANDOFF_TOKEN_RE.test('a b.c d.e f')).toBe(false);
  });
});

describe('loginPhone: what ?phone= may prefill', () => {
  it('a valid Egyptian mobile in any spelling → its local digits', () => {
    expect(loginPhone('01012345678')).toBe('01012345678');
    expect(loginPhone('+201012345678')).toBe('01012345678');
    expect(loginPhone('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
    expect(loginPhone('010 1234 5678')).toBe('01012345678');
  });
  it('anything else → null (never put in the field)', () => {
    for (const v of [null, undefined, '', '0223456789', 'admin@ecms.local', '<script>', '0101234567']) expect(loginPhone(v), String(v)).toBeNull();
  });
});
