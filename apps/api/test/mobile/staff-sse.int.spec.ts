/**
 * P8-A1 — the live notification stream and the app's devices (modules/notifications/stream-auth.ts, hub.ts HubStream.familyId)
 * over HTTP (staff-world.ts): an app token's stream is judged by ITS OWN device and family — another device's revocation
 * leaves it open, its own device's (logout, an admin's revoke, a password reset) closes it at once with `bye signed_out`;
 * a web stream of the same user is judged as before (a live web session keeps it open).
 */
import { listing, newDevice, openWorld, passwordOf, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { request as httpRequest, type ClientRequest } from 'node:http';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

interface Stream {
  status: number;
  events: { event: string; data: unknown }[];
  ended: boolean;
  next(event: string, timeoutMs?: number): Promise<{ event: string; data: unknown }>;
  close(): void;
}

/** GET /api/notifications/stream on the world's server (node:http: the Host header picks the center). */
function openStream(token: string, host = w.c1.host): Promise<Stream> {
  return new Promise((resolve, reject) => {
    let req: ClientRequest;
    const s: Stream = {
      status: 0, events: [], ended: false,
      async next(event, timeoutMs = 4000) {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const i = s.events.findIndex((e) => e.event === event);
          if (i >= 0) return s.events.splice(i, 1)[0]!;
          if (Date.now() > deadline) throw new Error(`no ${event} (got ${JSON.stringify(s.events)}, ended ${s.ended})`);
          await new Promise((r) => setTimeout(r, 25));
        }
      },
      close: () => req.destroy(),
    };
    req = httpRequest({ host: '127.0.0.1', port: w.port, method: 'GET', path: '/api/notifications/stream', headers: { host, authorization: `Bearer ${token}` } }, (res) => {
      s.status = res.statusCode ?? 0;
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (ch: string) => {
        buf += ch;
        let k: number;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, k);
          buf = buf.slice(k + 2);
          const event = /^event: (.+)$/m.exec(frame)?.[1];
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (event) s.events.push({ event, data: data ? JSON.parse(data) : null });
        }
      });
      res.on('end', () => (s.ended = true));
      res.on('error', () => (s.ended = true));
      resolve(s);
    });
    req.on('error', (e) => (s.status ? (s.ended = true) : reject(e)));
    req.end();
  });
}

describe.skipIf(!w.up)('the stream of an app device', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
  });

  it('opens with an m:t: token; another device\'s revocation leaves it open; its own device\'s closes it at once (bye signed_out)', async () => {
    const d = newDevice();
    const mine = await w.login(w.c1, 'secretary', d);
    const other = await w.login(w.c1, 'secretary', newDevice());
    const s = await openStream(mine.access);
    expect(s.status).toBe(200);
    await s.next('hello');
    // a web stream of the same user, with a live web session
    const web = await w.call<{ accessToken: string }>('POST', '/api/auth/login', { body: { login: w.c1.logins.secretary, password: passwordOf('secretary', 1) }, ecms: true });
    const ws = await openStream(web.body.accessToken);
    await ws.next('hello');
    // another device ends: neither stream is touched
    expect((await w.call('DELETE', `/api/auth/devices/${other.devicePublicId}`, { token: mine.access })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 300));
    expect(s.events.filter((e) => e.event === 'bye' || e.event === 'reauth')).toEqual([]);
    expect(ws.events.filter((e) => e.event === 'bye' || e.event === 'reauth')).toEqual([]);
    // its own device logs out: bye signed_out at once; the web stream stays
    expect((await w.call('POST', '/api/auth/mobile/logout', { app: d, body: { refreshToken: mine.refresh, deviceId: d.id } })).status).toBe(204);
    expect((await s.next('bye')).data).toMatchObject({ reason: 'signed_out' });
    await new Promise((r) => setTimeout(r, 200));
    expect(ws.events.filter((e) => e.event === 'bye' || e.event === 'reauth')).toEqual([]);
    ws.close();
    s.close();
  });

  it('an admin\'s revoke and a password reset close the app stream (bye signed_out)', async () => {
    const a = await w.login(w.c1, 'teacher', newDevice());
    const s = await openStream(a.access);
    await s.next('hello');
    const admin = await w.webToken(w.c1, 'admin');
    expect((await w.call('DELETE', `/api/users/${w.c1.users.teacher}/devices/${a.devicePublicId}`, { token: admin })).status).toBe(204);
    expect((await s.next('bye')).data).toMatchObject({ reason: 'signed_out' });
    s.close();
    const b = await w.login(w.c1, 'teacher', newDevice());
    const s2 = await openStream(b.access);
    await s2.next('hello');
    expect((await w.call('POST', `/api/users/${w.c1.users.teacher}/password`, { token: admin, body: { password: passwordOf('teacher', 1) } })).status).toBe(200);
    expect((await s2.next('bye')).data).toMatchObject({ reason: 'signed_out' });
    s2.close();
  });
});
