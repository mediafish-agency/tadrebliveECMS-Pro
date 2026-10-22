import { describe, expect, it } from 'vitest';
import { portalLoginUrl } from '@ecms/shared';
import { isLinkToken, linkTokenFromHash, takeLinkToken } from './portal-link';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';

describe('the login link (#t=<token>)', () => {
  it('reads the token from the fragment portalLoginUrl() builds, and from a fragment with other parameters', () => {
    const url = new URL(portalLoginUrl('https://nour.ecms.tadreb.live', TOKEN));
    expect(url.pathname).toBe('/portal/login');
    expect(linkTokenFromHash(url.hash)).toBe(TOKEN);
    expect(linkTokenFromHash(`#x=1&t=${TOKEN}`)).toBe(TOKEN);
    expect(linkTokenFromHash('#t=')).toBe('');
    expect(linkTokenFromHash('')).toBeNull();
    expect(linkTokenFromHash('#tab=1')).toBeNull();
    expect(linkTokenFromHash('#t=%E0%A4%A')).toBe('%E0%A4%A'); // a broken escape is kept as is (and refused as a token)
  });

  it('only a 43-character base64url token is worth a request', () => {
    expect(isLinkToken(TOKEN)).toBe(true);
    expect(isLinkToken(TOKEN.slice(1))).toBe(false);
    expect(isLinkToken(`${TOKEN.slice(1)}=`)).toBe(false);
    expect(isLinkToken('')).toBe(false);
    expect(isLinkToken(null)).toBe(false);
  });

  it('takes the token out of the address bar at once: path, query and history state kept, the whole fragment gone', () => {
    const calls: [unknown, string, string][] = [];
    const hist = { state: { navigationId: 1 }, replaceState: (s: unknown, t: string, u: string) => calls.push([s, t, u]) };
    expect(takeLinkToken({ hash: `#t=${TOKEN}`, pathname: '/portal/login', search: '?utm=wa' }, hist)).toBe(TOKEN);
    expect(calls).toEqual([[{ navigationId: 1 }, '', '/portal/login?utm=wa']]);
    // no fragment parameter: nothing is touched
    expect(takeLinkToken({ hash: '#section', pathname: '/portal', search: '' }, hist)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
