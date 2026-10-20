import { describe, expect, it } from 'vitest';
import { isLoopbackHost, myFawryDeepLink, pluginUrl, qrImageSrc, threeDsUrl } from './fawry-urls';

/** Where the payment pages may send the owner (docs/CART-PAYMENTS-PLAN.md §C): checked in the browser before opening. */
describe('threeDsUrl: Fawry\'s 3DS page only (https, FAWRY_REDIRECT_HOSTS)', () => {
  const center = 'demo.ecms.tadreb.live';

  it('https on atfawry.com, a subdomain, or Fawry staging', () => {
    for (const u of ['https://atfawry.com/ECommercePlugin/3ds/abc', 'https://www.atfawry.com/x?y=1', 'https://atfawry.fawrystaging.com/3ds/1'])
      expect(threeDsUrl(u, center), u).toBe(u);
  });

  it('anything else is refused: http, other hosts, look-alikes, credentials, a port, other schemes, not a string', () => {
    for (const u of [
      'http://atfawry.com/3ds', 'https://atfawry.com.evil.example/3ds', 'https://evilatfawry.com/x', 'https://user:pw@atfawry.com/x', 'https://atfawry.com:8443/x',
      'javascript:alert(1)', 'data:text/html,hi', '//atfawry.com/x', 'https://atfawry.com/a b', 'https://example.com/?u=https://atfawry.com',
    ]) expect(threeDsUrl(u, center), u).toBeNull();
    expect(threeDsUrl(42, center)).toBeNull();
    expect(threeDsUrl(null, center)).toBeNull();
  });

  it('the fake Odoo\'s page on 127.0.0.1 only while the app itself runs on a loopback host (dev, e2e)', () => {
    const fake = 'http://127.0.0.1:3492/__fawry/3ds/17';
    expect(threeDsUrl(fake, 'e2e-x.ecms.localhost')).toBe(fake);
    expect(threeDsUrl(fake, 'localhost')).toBe(fake);
    expect(threeDsUrl(fake, center)).toBeNull();
    expect(threeDsUrl('http://evil.example/x', 'localhost')).toBeNull();
  });

  it('loopback hosts', () => {
    for (const h of ['localhost', 'demo.ecms.localhost', '127.0.0.1', '[::1]']) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ['ecms.tadreb.live', 'localhost.evil.com', '127.0.0.2']) expect(isLoopbackHost(h), h).toBe(false);
  });
});

describe('pluginUrl: Fawry\'s card plugin page only (v1.3: https, FAWRY_REDIRECT_HOSTS, the plugin\'s path)', () => {
  const center = 'demo.ecms.tadreb.live';
  const q = '?accNo=is0N%2BYQzlE4%3D&customerProfileId=812&returnUrl=https%3A%2F%2Fapi.tadreb.live%2Fecms%2Ffawry%2Fcard%2Freturn%2Fn&locale=ar';

  it('the staging and production plugin pages', () => {
    for (const u of [`https://atfawry.fawrystaging.com/atfawry/plugin/card-token${q}`, `https://www.atfawry.com/atfawry/plugin/card-token${q}`]) expect(pluginUrl(u, center), u).toBe(u);
  });

  it('anything else is refused: a 3DS page, the old plugin path, a fragment, credentials, other hosts and schemes', () => {
    for (const u of [
      'https://atfawry.com/ECommercePlugin/3ds/abc', `https://www.atfawry.com/ECommercePlugin/addCard/creatCardToken.jsp${q}`, `https://www.atfawry.com/atfawry/plugin/card-token${q}#x`,
      `https://u:p@www.atfawry.com/atfawry/plugin/card-token${q}`, `https://evil.example/atfawry/plugin/card-token${q}`, `http://www.atfawry.com/atfawry/plugin/card-token${q}`,
      'javascript:alert(1)', `https://www.atfawry.com/atfawry/plugin/card-token/../x`, '',
    ]) expect(pluginUrl(u, center), u).toBeNull();
    expect(pluginUrl(null, center)).toBeNull();
  });

  it('the fake Odoo\'s plugin page on 127.0.0.1 only while the app itself runs on a loopback host', () => {
    const fake = `http://127.0.0.1:3496/atfawry/plugin/card-token${q}`;
    expect(pluginUrl(fake, 'cart-a.ecms.localhost')).toBe(fake);
    expect(pluginUrl(fake, center)).toBeNull();
    expect(pluginUrl('http://127.0.0.1:3496/__fawry/3ds/1', 'localhost')).toBeNull();
  });
});

describe('myFawryDeepLink: the scheme allowlist', () => {
  it('myfawry:// and fawry:// only', () => {
    expect(myFawryDeepLink('myfawry://pay?ref=9876543212')).toBe('myfawry://pay?ref=9876543212');
    expect(myFawryDeepLink('fawry://pay/123')).toBe('fawry://pay/123');
    for (const u of ['javascript:alert(1)', 'https://myfawry.com', 'intent://pay#Intent;scheme=myfawry;end', 'myfawry://pay ref', '', null])
      expect(myFawryDeepLink(u), String(u)).toBeNull();
  });
});

describe('qrImageSrc: a base64 data: image only, never a remote URL', () => {
  it('png / svg data URIs pass; anything else is refused', () => {
    expect(qrImageSrc('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(qrImageSrc('data:image/svg+xml;base64,PHN2Zz4=')).toBe('data:image/svg+xml;base64,PHN2Zz4=');
    for (const s of ['https://fawry.com/qr.png', 'data:text/html;base64,PGI+', 'data:image/png,raw', 'data:image/png;base64,abc"onerror=x', null, 12])
      expect(qrImageSrc(s), String(s)).toBeNull();
    expect(qrImageSrc(`data:image/png;base64,${'A'.repeat(600 * 1024)}`)).toBeNull();
  });
});
