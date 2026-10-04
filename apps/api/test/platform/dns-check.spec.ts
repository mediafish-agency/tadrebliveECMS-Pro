/**
 * Review findings 15/18: DNS routing alone (CNAME into *.base or A = the shared IP) proved nothing about WHICH
 * center the domain's owner meant. Verification now needs this claim's TXT token AND routing to the claiming
 * center's own primary subdomain (or the platform IP).
 */
import { describe, expect, it } from 'vitest';
import { checkDomainDns, verifyRecordName, verifyRecordValue, type DnsTarget } from '../../src/platform/dns-check.js';
import { FakeDns } from './fake-dns.js';

const IP = '203.0.113.7';
const DOMAIN = 'portal.b-academy.com';
const TOKEN_A = 'a'.repeat(32);
const TOKEN_B = 'b'.repeat(32);
/** center A is the claimer in every case below */
const claimA: DnsTarget = { cnameTargets: ['center-a.ecms.tadreb.live'], publicIp: IP, token: TOKEN_A, allowLocalhost: false };

describe('verify record names', () => {
  it('uses _ecms-verify.<domain> = ecms-verify=<token>', () => {
    expect(verifyRecordName(DOMAIN)).toBe('_ecms-verify.portal.b-academy.com');
    expect(verifyRecordValue(TOKEN_A)).toBe(`ecms-verify=${TOKEN_A}`);
  });
});

describe('checkDomainDns', () => {
  it('takeover: routing to the platform without THIS claim\'s TXT token does not verify', async () => {
    // B pointed its domain at its own center subdomain; the wildcard resolves to the shared IP
    const dns = new FakeDns().set(DOMAIN, { cname: ['center-b.ecms.tadreb.live'], a: [IP] });
    const f = await checkDomainDns(DOMAIN, claimA, dns);
    expect(f).toMatchObject({ ok: false, owned: false, pointed: true });

    // B's own TXT token does not help A either
    dns.set(verifyRecordName(DOMAIN), { txt: [[verifyRecordValue(TOKEN_B)]] });
    expect(await checkDomainDns(DOMAIN, claimA, dns)).toMatchObject({ ok: false, owned: false });
    // ... but verifies B's claim
    expect((await checkDomainDns(DOMAIN, { ...claimA, cnameTargets: ['center-b.ecms.tadreb.live'], token: TOKEN_B }, dns)).ok).toBe(true);
  });

  it('looks the token up at _ecms-verify.<domain>', async () => {
    const dns = new FakeDns();
    await checkDomainDns(DOMAIN, claimA, dns);
    expect(dns.queried).toContain('_ecms-verify.portal.b-academy.com');
  });

  it('TXT token + CNAME to the claimer\'s own primary subdomain verifies', async () => {
    const dns = new FakeDns()
      .set(DOMAIN, { cname: ['Center-A.ecms.tadreb.live.'] })
      .set(verifyRecordName(DOMAIN), { txt: [['v=spf1 -all'], [verifyRecordValue(TOKEN_A)]] });
    expect(await checkDomainDns(DOMAIN, claimA, dns)).toMatchObject({ ok: true, owned: true, pointed: true });
  });

  it('TXT token + A record = PUBLIC_IP verifies (apex domains)', async () => {
    const dns = new FakeDns().set('b-academy.com', { a: [IP] }).set(verifyRecordName('b-academy.com'), { txt: [[verifyRecordValue(TOKEN_A)]] });
    expect((await checkDomainDns('b-academy.com', claimA, dns)).ok).toBe(true);
  });

  it('a CNAME to another center\'s subdomain is not routing proof for the claimer', async () => {
    const dns = new FakeDns()
      .set(DOMAIN, { cname: ['center-b.ecms.tadreb.live'] })
      .set(verifyRecordName(DOMAIN), { txt: [[verifyRecordValue(TOKEN_A)]] });
    expect(await checkDomainDns(DOMAIN, claimA, dns)).toMatchObject({ ok: false, owned: true, pointed: false });
  });

  it('the TXT token alone (domain not pointed at us) does not verify', async () => {
    const dns = new FakeDns().set(DOMAIN, { a: ['198.51.100.1'] }).set(verifyRecordName(DOMAIN), { txt: [[verifyRecordValue(TOKEN_A)]] });
    expect(await checkDomainDns(DOMAIN, claimA, dns)).toMatchObject({ ok: false, owned: true, pointed: false });
  });

  it('joins split TXT chunks and tolerates quotes kept by DNS panels', async () => {
    const value = verifyRecordValue(TOKEN_A);
    const split = new FakeDns().set(DOMAIN, { a: [IP] }).set(verifyRecordName(DOMAIN), { txt: [[value.slice(0, 10), value.slice(10)]] });
    expect((await checkDomainDns(DOMAIN, claimA, split)).ok).toBe(true);
    const quoted = new FakeDns().set(DOMAIN, { a: [IP] }).set(verifyRecordName(DOMAIN), { txt: [[`"${value}"`]] });
    expect((await checkDomainDns(DOMAIN, claimA, quoted)).ok).toBe(true);
    const partial = new FakeDns().set(DOMAIN, { a: [IP] }).set(verifyRecordName(DOMAIN), { txt: [[`${value}x`]] });
    expect((await checkDomainDns(DOMAIN, claimA, partial)).ok).toBe(false);
  });

  it('a claim without a token never verifies', async () => {
    const dns = new FakeDns().set(DOMAIN, { a: [IP] }).set(verifyRecordName(DOMAIN), { txt: [['ecms-verify=']] });
    expect((await checkDomainDns(DOMAIN, { ...claimA, token: null }, dns)).ok).toBe(false);
    expect((await checkDomainDns(DOMAIN, { ...claimA, token: '' }, dns)).ok).toBe(false);
  });

  it('lookup failures count as nothing found', async () => {
    const failing = { resolveCname: () => Promise.reject(new Error('ETIMEOUT')), resolve4: () => Promise.reject(new Error('ETIMEOUT')), resolveTxt: () => Promise.reject(new Error('ESERVFAIL')) };
    expect(await checkDomainDns(DOMAIN, claimA, failing)).toEqual({ ok: false, owned: false, pointed: false, cname: [], a: [], txt: [] });
  });

  it('development: *.localhost names pass without DNS only when allowed', async () => {
    const dns = new FakeDns();
    expect((await checkDomainDns('x.localhost', { ...claimA, allowLocalhost: true }, dns)).ok).toBe(true);
    expect(dns.queried).toEqual([]);
    expect((await checkDomainDns('x.localhost', claimA, dns)).ok).toBe(false);
  });
});
