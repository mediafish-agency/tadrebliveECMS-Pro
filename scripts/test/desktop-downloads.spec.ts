/**
 * The desktop downloads folder on a real Caddy (deploy/caddy/files.caddy `(downloads)`, P8-D): the auto-update's
 * /downloads/latest.json answers 204 while none is published (tauri-plugin-updater reads it as «no update»), is served
 * with `Cache-Control: no-cache` once published (every check revalidates), and the rest of the block is as before
 * (manifest.json 204 / JSON, installers as attachments with the 5-minute cache). Needs a Caddy binary (CADDY_BIN, the
 * pinned .tmp/caddy-bin/caddy or PATH); skipped without one.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CADDY, SNIPPET_DIR, caddyEnv, freePort, get, snippet, waitFor } from './fixtures/caddy-harness';

describe('the (downloads) block as committed', () => {
  it('serves latest.json no-cache, and a 204 while it is missing', () => {
    const block = snippet('downloads');
    expect(block).toMatch(/@latest path \/latest\.json\n\t\theader @latest >Cache-Control "no-cache"/);
    expect(block).toMatch(/@nolatest \{\n\t\t\tpath \/latest\.json\n\t\t\tnot file\n\t\t\}\n\t\trespond @nolatest 204/);
    // the 204s come before file_server, which would 404 a missing file
    expect(block.indexOf('respond @nolatest 204')).toBeLessThan(block.indexOf('file_server'));
  });
});

describe.skipIf(!CADDY)('/downloads/* on a real Caddy', () => {
  let dir: string;
  let downloads: string;
  let port: number;
  let caddy: ChildProcess;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-desktop-downloads-'));
    downloads = join(dir, 'downloads');
    mkdirSync(downloads);
    port = await freePort();
    writeFileSync(
      join(dir, 'Caddyfile'),
      `{\n\tadmin off\n\tauto_https off\n\tpersist_config off\n}\nimport ${join(SNIPPET_DIR, 'files.caddy')}\nhttp://127.0.0.1:${port} {\n\timport downloads ${downloads}\n}\n`,
    );
    caddy = spawn(CADDY!, ['run', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { cwd: dir, env: caddyEnv(dir), stdio: 'ignore' });
    await waitFor(async () => (await get(port, '127.0.0.1', '/downloads/manifest.json')).status === 204);
  });
  afterAll(() => {
    caddy?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers 204 for latest.json and manifest.json while nothing is published', async () => {
    for (const path of ['/downloads/latest.json', '/downloads/manifest.json']) {
      const r = await get(port, '127.0.0.1', path);
      expect(r.status, path).toBe(204);
      expect(r.body, path).toBe('');
    }
    // any other missing file is a plain 404
    expect((await get(port, '127.0.0.1', '/downloads/ecms-pro-0.2.0-x64-setup.exe')).status).toBe(404);
  });

  it('serves a published latest.json as JSON that every check revalidates', async () => {
    const latest = { version: '0.2.0', notes: 'ECMS Pro 0.2.0', pub_date: '2026-10-21T19:12:00.000Z', platforms: {} };
    writeFileSync(join(downloads, 'latest.json'), JSON.stringify(latest));
    const r = await get(port, '127.0.0.1', '/downloads/latest.json');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['content-type']).toMatch(/^application\/json/);
    expect(r.headers['content-disposition']).toBeUndefined();
    expect(JSON.parse(r.body)).toEqual(latest);
  });

  it('leaves the rest of the block as it was: the manifest and the installers cached 5 minutes, installers as attachments', async () => {
    writeFileSync(join(downloads, 'manifest.json'), '{"version":"0.2.0","publishedAt":"2026-10-21T19:12:00.000Z","files":[]}');
    writeFileSync(join(downloads, 'ecms-pro-0.2.0-amd64.AppImage'), 'appimage');
    writeFileSync(join(downloads, 'ecms-pro-0.2.0-universal.app.tar.gz'), 'tar');
    const manifest = await get(port, '127.0.0.1', '/downloads/manifest.json');
    expect(manifest.status).toBe(200);
    expect(manifest.headers['cache-control']).toBe('public, max-age=300');
    const installer = await get(port, '127.0.0.1', '/downloads/ecms-pro-0.2.0-amd64.AppImage');
    expect(installer.status).toBe(200);
    expect(installer.headers['content-disposition']).toBe('attachment');
    expect(installer.headers['cache-control']).toBe('public, max-age=300');
    // the macOS updater artifact: fetched by the app, a plain file
    const tar = await get(port, '127.0.0.1', '/downloads/ecms-pro-0.2.0-universal.app.tar.gz');
    expect(tar.status).toBe(200);
    expect(tar.body).toBe('tar');
  });
});
