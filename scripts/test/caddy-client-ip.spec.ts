/**
 * Cloudflare's proxy in front of ecms.tadreb.live (2026-10-24): deploy/Caddyfile trusts CF-Connecting-IP only from
 * Cloudflare's published ranges, and every hop to the API or ecms-site passes Caddy's {client_ip} as the ONE
 * X-Forwarded-For entry — the API (trust proxy: loopback) and ecms-site (site/server.ts clientIp) both read the LAST
 * entry, so a trusted proxy's address appended after the visitor's would become every visitor's address (the rate
 * limits, the OTP's per-address caps, the ad relay's IP).
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CADDY, CADDYFILE, SNIPPETS, freePort, get, localCaddyfile, runCaddy, type Running } from './fixtures/caddy-harness';

/** https://www.cloudflare.com/ips-v4 and /ips-v6 as of 2026-10-24 — update both when Cloudflare publishes a change. */
const CLOUDFLARE_RANGES = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];
const XFF_LINE = 'header_up X-Forwarded-For {client_ip}';

describe('deploy/Caddyfile: the client address behind Cloudflare', () => {
  it('trusts CF-Connecting-IP from exactly Cloudflare\'s published ranges', () => {
    const servers = /\n\tservers \{\n\t\ttrusted_proxies static ([^\n]+)\n\t\tclient_ip_headers CF-Connecting-IP\n\t\}\n/.exec(CADDYFILE);
    expect(servers, 'the global `servers` block').not.toBeNull();
    expect(servers![1].split(' ')).toEqual(CLOUDFLARE_RANGES);
  });

  it('every hop to the API or ecms-site sets X-Forwarded-For to {client_ip}; the CDN hop does not', () => {
    for (const file of ['api.caddy', 'platform.caddy', 'center.caddy']) {
      const text = SNIPPETS.get(file)!;
      const hops = [...text.matchAll(/^(\t+)reverse_proxy \{args\[[01]\]\}(.*)$/gm)];
      expect(hops.length, file).toBeGreaterThan(0);
      for (const hop of hops) {
        expect(hop[2], `${file}: a one-line hop cannot set the header`).toBe(' {');
        const next = text.slice(hop.index! + hop[0].length + 1).split('\n')[0];
        expect(next, `${file}: the line after ${hop[0].trim()}`).toBe(`${hop[1]}\t${XFF_LINE}`);
      }
    }
    expect(SNIPPETS.get('files.caddy')).not.toContain(XFF_LINE);
  });
});

describe.skipIf(!CADDY)('Caddy: the X-Forwarded-For the upstreams see', () => {
  let dir: string;
  let api: Server;
  let site: Server;
  const seen: { path: string; headers: IncomingHttpHeaders }[] = [];
  const running: Running[] = [];
  let cloudflare: Running; // 127.0.0.1 plays a Cloudflare edge (a trusted proxy)
  let direct: Running; // production's trust list: 127.0.0.1 is an ordinary visitor

  const upstream = () => createServer((req, res) => {
    seen.push({ path: req.url ?? '', headers: req.headers });
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  });
  /** The rewritten production Caddyfile with a `servers` block in its (local) global options. */
  const withServers = (src: string, trusted: string): string =>
    src.replace(/^\{\n/, `{\n\tservers {\n\t\ttrusted_proxies static ${trusted}\n\t\tclient_ip_headers CF-Connecting-IP\n\t}\n`);

  async function start(name: string, trusted: string, apiPort: number, sitePort: number): Promise<Running> {
    const [port, admin] = [await freePort(), await freePort()];
    const d = join(dir, name);
    mkdirSync(join(d, 'web'), { recursive: true });
    const src = localCaddyfile(CADDYFILE, { port, admin, api: apiPort, site: sitePort, web: join(d, 'web'), files: join(d, 'files'), downloads: join(d, 'downloads'), dir: d, centers: 'center_site' });
    const r = await runCaddy(d, withServers(src, trusted), port, admin);
    running.push(r);
    return r;
  }
  /** The X-Forwarded-For the upstream saw for the last request to `path`. */
  const xffOf = (path: string): string | undefined => [...seen].reverse().find((s) => s.path === path)?.headers['x-forwarded-for'] as string | undefined;
  const FORGED = { 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '198.51.100.7' };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'caddy-client-ip-'));
    const [apiPort, sitePort] = [await freePort(), await freePort()];
    api = upstream().listen(apiPort, '127.0.0.1');
    site = upstream().listen(sitePort, '127.0.0.1');
    cloudflare = await start('cloudflare', '127.0.0.1/32 ::1/128', apiPort, sitePort);
    direct = await start('direct', CLOUDFLARE_RANGES.join(' '), apiPort, sitePort);
  }, 30_000);

  afterAll(() => {
    for (const r of running) r.proc.kill();
    api?.close();
    site?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('from a trusted proxy: the visitor CF-Connecting-IP names, alone — the API, the marketing site, a center', async () => {
    await get(cloudflare.port, 'ecms.localhost', '/api/public/health', 'GET', FORGED);
    expect(xffOf('/api/public/health')).toBe('203.0.113.9');
    await get(cloudflare.port, 'ecms.localhost', '/pricing', 'GET', FORGED);
    expect(xffOf('/pricing')).toBe('203.0.113.9');
    await get(cloudflare.port, 'demo.localhost', '/', 'GET', FORGED);
    expect(xffOf('/')).toBe('203.0.113.9');
  });

  it('from anyone else: the peer itself — a forged CF-Connecting-IP or X-Forwarded-For is ignored', async () => {
    await get(direct.port, 'ecms.localhost', '/api/public/health', 'GET', FORGED);
    expect(xffOf('/api/public/health')).toBe('127.0.0.1');
    await get(direct.port, 'ecms.localhost', '/pricing', 'GET', FORGED);
    expect(xffOf('/pricing')).toBe('127.0.0.1');
    await get(direct.port, 'demo.localhost', '/', 'GET', FORGED);
    expect(xffOf('/')).toBe('127.0.0.1');
  });
});
