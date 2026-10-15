/** Pure helpers for host → context resolution (unit-tested in test/core/host.spec.ts). */
import type { Lang } from '@ecms/shared';

export type ContextKind = 'public' | 'platform' | 'tenant';

const HOST_RE = /^[a-z0-9.-]{1,253}$/;

/** Lowercase, strip port and trailing dots; null when it is not a plausible DNS name. */
export function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let h = raw.trim().toLowerCase();
  if (!h || h.startsWith('[')) return null; // IPv6 literals never map to a center
  const colon = h.indexOf(':');
  if (colon >= 0) {
    if (!/^\d{1,5}$/.test(h.slice(colon + 1))) return null;
    h = h.slice(0, colon);
  }
  h = h.replace(/\.+$/, '');
  if (!HOST_RE.test(h) || h.startsWith('.') || h.startsWith('-') || h.includes('..')) return null;
  return h;
}

/**
 * Exact paths served the same on every host without a tenant lookup (and so without opening a tenant pool): the
 * deploy health check, the public sites' beacons — the first-party analytics relay and Core Web Vitals, which record
 * the host only as 'platform' / 'center' (docs/SAAS-DESIGN.md §1.6) — and Odoo's signed billing doorbell (Phase 2,
 * docs/ODOO-ECMS-API.md §11: Odoo posts to whatever host its client's Callback URL names, `127.0.0.1:<port>` locally).
 * Their controllers are @AnyHost() @Public().
 */
const PUBLIC_PATHS: ReadonlySet<string> = new Set(['/api/public/health', '/api/public/collect', '/api/public/rum', '/api/public/billing/odoo-events']);

/**
 * Path PREFIXES served the same way: Meta's WhatsApp Business webhook of every center (Phase 5,
 * `/api/public/wa/hook/<key>`; whatsapp.ts WA_HOOK_PATH_PREFIX) — on the platform host whatever the center's domain, its
 * route found by the opaque key in the PLATFORM's wa_routes, so a locked / suspended center or a changed slug never
 * loses an event (its controller is @AnyHost() @Public()).
 */
const PUBLIC_PREFIXES: readonly string[] = ['/api/public/wa/hook/'];

/** Paths that skip tenant resolution entirely (health, beacons, webhooks, Caddy's on-demand TLS ask under /internal). */
export function isPublicPath(path: string): boolean {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return PUBLIC_PATHS.has(p) || p === '/internal' || p.startsWith('/internal/') || PUBLIC_PREFIXES.some((x) => p.startsWith(x) && p.length > x.length);
}

/** Which context a request runs in, before any DB lookup. 'tenant' still needs the domain lookup. */
export function classifyRequest(path: string, host: string | null, platformHost: string): ContextKind {
  if (isPublicPath(path)) return 'public';
  if (host && host === platformHost.toLowerCase()) return 'platform';
  return 'tenant';
}

/** 'en' when English is the client's first preference, else Arabic (primary language). */
export function langFromHeader(header: string | null | undefined): Lang {
  const first = (header ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  return first === 'en' || first.startsWith('en-') ? 'en' : 'ar';
}

export function isLoopback(addr: string | null | undefined): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1' || addr.startsWith('127.');
}

/** Primary subdomain of a center: `<slug>.<TENANT_BASE_DOMAIN>`. */
export const primaryDomainFor = (slug: string, baseDomain: string): string => `${slug}.${baseDomain.toLowerCase()}`;

/** Public URL of a host (https in production; the dev web server, port 4300 unless given, otherwise). */
export function publicUrl(host: string, production: boolean, devPort = 4300): string {
  return production ? `https://${host}` : `http://${host}:${devPort}`;
}
