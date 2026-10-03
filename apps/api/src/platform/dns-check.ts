/** Does a custom domain point at us? CNAME → *.TENANT_BASE_DOMAIN / PLATFORM_HOST, or an A record = PUBLIC_IP. */
import { Resolver } from 'node:dns/promises';

export interface DnsTarget {
  baseDomain: string;
  platformHost: string;
  publicIp: string;
  /** development: '*.localhost' names count as pointed (they never resolve through DNS) */
  allowLocalhost: boolean;
}

export interface DnsFinding {
  ok: boolean;
  cname: string[];
  a: string[];
}

const strip = (s: string) => s.toLowerCase().replace(/\.+$/, '');

export function cnameMatches(cname: string, t: Pick<DnsTarget, 'baseDomain' | 'platformHost'>): boolean {
  const c = strip(cname);
  const base = strip(t.baseDomain);
  return c === base || c.endsWith(`.${base}`) || c === strip(t.platformHost);
}

async function safe(fn: () => Promise<string[]>): Promise<string[]> {
  try {
    return await fn();
  } catch {
    return [];
  }
}

export async function checkDomainDns(domain: string, t: DnsTarget): Promise<DnsFinding> {
  if (t.allowLocalhost && domain.endsWith('.localhost')) return { ok: true, cname: [], a: [] };
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  const [cname, a] = await Promise.all([safe(() => resolver.resolveCname(domain)), safe(() => resolver.resolve4(domain))]);
  const ok = cname.some((c) => cnameMatches(c, t)) || a.includes(t.publicIp);
  return { ok, cname, a };
}
