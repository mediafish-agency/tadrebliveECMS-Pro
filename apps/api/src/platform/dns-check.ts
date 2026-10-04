/**
 * Custom-domain verification against public DNS. A claim is verified only when DNS proves that whoever
 * controls the domain backs THIS center (review findings 15/18):
 *   1. ownership: TXT `_ecms-verify.<domain>` = `ecms-verify=<token>`, the random token of that center's claim; AND
 *   2. routing:   CNAME → the claiming center's own primary subdomain, or an A record = PUBLIC_IP.
 * Routing alone proves nothing about which center the owner meant (every `<slug>.<base>` and the shared IP serve
 * all centers), so it is never enough on its own. Lookups go through the `DnsLookup` port so tests can fake DNS.
 */
import { Resolver } from 'node:dns/promises';

/** Label of the ownership TXT record: `_ecms-verify.<domain>`. */
export const VERIFY_LABEL = '_ecms-verify';
export const verifyRecordName = (domain: string): string => `${VERIFY_LABEL}.${domain}`;
export const verifyRecordValue = (token: string): string => `ecms-verify=${token}`;

/** The three lookups the check needs (node:dns/promises Resolver shape). */
export interface DnsLookup {
  resolveCname(name: string): Promise<string[]>;
  resolve4(name: string): Promise<string[]>;
  resolveTxt(name: string): Promise<string[][]>;
}

/** Real DNS (3 s timeout, 2 tries per query). */
export function systemDns(): DnsLookup {
  const r = new Resolver({ timeout: 3000, tries: 2 });
  return { resolveCname: (n) => r.resolveCname(n), resolve4: (n) => r.resolve4(n), resolveTxt: (n) => r.resolveTxt(n) };
}

export interface DnsTarget {
  /** hosts a CNAME may point at: the claiming center's own primary subdomain(s), never any `*.base` */
  cnameTargets: readonly string[];
  publicIp: string;
  /** the claim's verify token; null → ownership cannot be proven */
  token: string | null;
  /** development: '*.localhost' names count as verified (they never resolve through DNS) */
  allowLocalhost: boolean;
}

export interface DnsFinding {
  ok: boolean;
  /** the TXT ownership record carries this claim's token */
  owned: boolean;
  /** CNAME → own primary subdomain, or A = PUBLIC_IP */
  pointed: boolean;
  cname: string[];
  a: string[];
  /** TXT values found at `_ecms-verify.<domain>` (chunks joined) */
  txt: string[];
}

const strip = (s: string) => s.toLowerCase().replace(/\.+$/, '');

/**
 * Does `cname` point into the platform (base domain, any center subdomain or the platform host)?
 * Routing hint only: it does NOT tell which center the domain belongs to, so verification never relies on it.
 */
export function cnameMatches(cname: string, t: { baseDomain: string; platformHost: string }): boolean {
  const c = strip(cname);
  const base = strip(t.baseDomain);
  return c === base || c.endsWith(`.${base}`) || c === strip(t.platformHost);
}

/** TXT value as published (some DNS panels keep the quotes the user typed). */
const txtValue = (chunks: readonly string[]): string => chunks.join('').trim().replace(/^"(.*)"$/, '$1').trim();

async function safe<T>(fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch {
    return []; // NXDOMAIN / NODATA / timeout → nothing found
  }
}

export async function checkDomainDns(domain: string, t: DnsTarget, dns: DnsLookup = systemDns()): Promise<DnsFinding> {
  if (t.allowLocalhost && domain.endsWith('.localhost')) return { ok: true, owned: true, pointed: true, cname: [], a: [], txt: [] };
  const [cname, a, txtRaw] = await Promise.all([
    safe(() => dns.resolveCname(domain)),
    safe(() => dns.resolve4(domain)),
    safe(() => dns.resolveTxt(verifyRecordName(domain))),
  ]);
  const txt = txtRaw.map(txtValue);
  const targets = new Set(t.cnameTargets.map(strip));
  const owned = !!t.token && txt.includes(verifyRecordValue(t.token));
  const pointed = cname.some((c) => targets.has(strip(c))) || a.includes(t.publicIp);
  return { ok: owned && pointed, owned, pointed, cname, a, txt };
}
