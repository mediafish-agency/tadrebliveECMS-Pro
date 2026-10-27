/**
 * P8-A3 — the payload contract (docs/PHASE8-APPS-PLAN.md §2.9 «The payload contract», §7 «Push payload privacy»):
 * every message push-message.ts builds — every STAFF_PUSH_KINDS and PORTAL_PUSH_KINDS kind, with and without a collapse
 * key, ids of every size — carries loc-keys and ids only: pushPrivacyViolations(message) = [] (no Arabic letter, no `+20`,
 * no `@`, no run of 4+ digits outside the id / TTL / expiry / collapse fields, no literal title / body), the loc-keys are
 * pushLocKey's (Android resource names), the channel the kind's, `visibility` PRIVATE, `s` the device's public id (and the
 * APNs thread), the TTL left in `android.ttl` and `apns-expiration`. The checker itself catches each kind of leak.
 * (The pipeline spec runs the same check on every body the fake FCM received.)
 */
import { describe, expect, it } from 'vitest';
import { PORTAL_PUSH_KINDS, STAFF_PUSH_KINDS, pushLocKey, pushPrivacyViolations } from '@ecms/shared';
import { buildFcmMessage, pushKindDef, pushRowPayloadOk } from '../../src/modules/push/push-message.js';

const DEVICE = { publicId: '3f2c9a10-4b7d-4e21-9f00-123456789abc', token: 'fcm-token:APA91bExampleTokenValue_with-symbols1234567890' };
const NOW = new Date('2026-10-22T10:00:00Z');
const EXPIRES = new Date('2026-10-22T16:00:00Z');

describe('the FCM message of every kind: loc-keys and ids only', () => {
  const cases = [
    ...Object.entries(STAFF_PUSH_KINDS).map(([kind, def]) => ({ target: 'staff' as const, kind, data: { v: '1', k: kind, r: def.route, id: '123456789' } })),
    ...Object.entries(PORTAL_PUSH_KINDS).map(([kind, def]) => ({ target: 'portal' as const, kind, data: { v: '1', k: kind, r: def.route, id: '987654321', sid: '45678' } })),
  ];

  it('covers all 15 staff and 8 portal kinds', () => {
    expect(cases.filter((c) => c.target === 'staff')).toHaveLength(15);
    expect(cases.filter((c) => c.target === 'portal')).toHaveLength(8);
  });

  for (const c of cases) {
    it(`${c.target} ${c.kind}`, () => {
      for (const collapseKey of [null, c.kind === 'chat.inbound' ? 'chat:1234567' : null]) {
        const m = buildFcmMessage({ target: c.target, kind: c.kind, data: c.data, collapseKey, expiresAt: EXPIRES }, DEVICE, NOW);
        expect(pushPrivacyViolations(m), JSON.stringify(m)).toEqual([]);
        const def = pushKindDef(c.target, c.kind)!;
        const android = m['android'] as { priority: string; ttl: string; collapse_key?: string; notification: Record<string, string> };
        const apns = m['apns'] as { headers: Record<string, string>; payload: { aps: { alert: Record<string, string>; 'thread-id': string; sound: string } } };
        expect(m['token']).toBe(DEVICE.token);
        expect(m['data']).toEqual({ ...c.data, s: DEVICE.publicId });
        expect(android.notification).toMatchObject({
          title_loc_key: pushLocKey(c.target, c.kind, 't'), body_loc_key: pushLocKey(c.target, c.kind, 'b'), channel_id: def.channel, visibility: 'PRIVATE',
        });
        expect(android.notification['title_loc_key']).toMatch(/^push_[sp]_[a-z0-9_]+_t$/);
        expect(android.priority).toBe(def.priority === 'high' ? 'HIGH' : 'NORMAL');
        expect(android.ttl).toBe('21600s');
        expect(apns.headers['apns-expiration']).toBe(String(EXPIRES.getTime() / 1000));
        expect(apns.headers['apns-priority']).toBe(def.priority === 'high' ? '10' : '5');
        expect(apns.payload.aps.alert).toEqual({ 'title-loc-key': pushLocKey(c.target, c.kind, 't'), 'loc-key': pushLocKey(c.target, c.kind, 'b') });
        expect(apns.payload.aps['thread-id']).toBe(DEVICE.publicId);
        if (collapseKey) {
          expect(android.collapse_key).toBe(collapseKey);
          expect(android.notification['tag']).toBe(collapseKey);
          expect(apns.headers['apns-collapse-id']).toBe(collapseKey);
        } else {
          expect(android.collapse_key).toBeUndefined();
        }
        // nothing but these keys at the top
        expect(Object.keys(m).sort()).toEqual(['android', 'apns', 'data', 'token']);
      }
    });
  }

  it('a row past its expiry still builds with ttl 0s (the drain expires it before a send)', () => {
    const m = buildFcmMessage({ target: 'portal', kind: 'payment.recorded', data: { v: '1', k: 'payment.recorded', r: 'p.receipts' }, collapseKey: null, expiresAt: NOW }, DEVICE, new Date(NOW.getTime() + 5000));
    expect((m['android'] as { ttl: string }).ttl).toBe('0s');
  });

  it('a kind of the other target (or unknown) is refused', () => {
    expect(() => buildFcmMessage({ target: 'staff', kind: 'payment.recorded', data: {}, collapseKey: null, expiresAt: EXPIRES }, DEVICE)).toThrow();
    expect(() => buildFcmMessage({ target: 'portal', kind: 'announcement', data: {}, collapseKey: null, expiresAt: EXPIRES }, DEVICE)).toThrow();
  });

  it('the checker catches every kind of leak', () => {
    const base = buildFcmMessage({ target: 'portal', kind: 'attendance.absent', data: { v: '1', k: 'attendance.absent', r: 'p.attendance', id: '1', sid: '2' }, collapseKey: null, expiresAt: EXPIRES }, DEVICE, NOW);
    const leak = (patch: (m: Record<string, unknown>) => void) => {
      const m = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
      patch(m);
      return pushPrivacyViolations(m);
    };
    expect(leak((m) => { (m['data'] as Record<string, string>)['name'] = 'يوسف أحمد'; })).toEqual(['data.name: arabic']);
    expect(leak((m) => { (m['data'] as Record<string, string>)['phone'] = '+201012345678'; })).toEqual(['data.phone: contact', 'data.phone: digits']);
    expect(leak((m) => { (m['data'] as Record<string, string>)['amount'] = '1500'; })).toEqual(['data.amount: digits']);
    expect(leak((m) => { ((m['android'] as Record<string, Record<string, string>>)['notification']!)['title'] = 'Absent'; })).toEqual(['android.notification.title: text']);
    expect(leak((m) => { (m['data'] as Record<string, string>)['link'] = 'mailto:a@b.c'; })).toEqual(['data.link: contact']);
  });
});

describe('the payload allowlist at send (P8-Q): only what the producers write', () => {
  it('ids as integers, a route of the row\'s target, a chat collapse key, no other key', () => {
    expect(pushRowPayloadOk({ target: 'staff', data: { v: '1', k: 'announcement', r: 'notifications', id: '42' }, collapseKey: null })).toBe(true);
    expect(pushRowPayloadOk({ target: 'portal', data: { v: '1', k: 'payment.recorded', r: 'p.receipts', id: '7', sid: '3' }, collapseKey: null })).toBe(true);
    expect(pushRowPayloadOk({ target: 'staff', data: { v: '1', k: 'chat.inbound', r: 'chat', id: '9' }, collapseKey: 'chat:9' })).toBe(true);
    const bads: { target: 'staff' | 'portal'; data: Record<string, string>; collapseKey: string | null }[] = [
      { target: 'staff', data: { v: '1', k: 'announcement', r: 'notifications', id: '01012345678x' }, collapseKey: null },
      { target: 'portal', data: { v: '1', k: 'payment.recorded', r: 'p.receipts', id: '7', sid: '+201012345678' }, collapseKey: null },
      { target: 'staff', data: { v: '1', k: 'announcement', r: 'p.receipts', id: '1' }, collapseKey: null },
      { target: 'staff', data: { v: '1', k: 'announcement', r: 'notifications', id: '1', name: 'منى' }, collapseKey: null },
      { target: 'staff', data: { v: '1', k: 'chat.inbound', r: 'chat', id: '1' }, collapseKey: 'chat:منى' },
      { target: 'staff', data: { v: '1', k: 'announcement', r: 'toString', id: '1' }, collapseKey: null },
    ];
    for (const bad of bads) expect(pushRowPayloadOk(bad), JSON.stringify(bad)).toBe(false);
  });
});
