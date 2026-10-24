import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { API, localizeDeviceLabel, type PortalSessionDto } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { apiError, noContent, offline, portalHarness, type Reply } from '../portal-harness.testing';
import { PortalSession } from '../portal-session';
import { PortalDevicesStore, deviceIcon } from './portal-devices.store';

const now = new Date().toISOString();
const DEVICES: PortalSessionDto[] = [
  { id: 9, deviceLabel: 'Chrome على Android', createdAt: now, lastUsedAt: now, current: true },
  { id: 7, deviceLabel: 'Safari على iPhone', createdAt: now, lastUsedAt: null, current: false },
  { id: 5, deviceLabel: null, createdAt: now, lastUsedAt: null, current: false },
];

function harness(answer: (method: string, url: string) => Reply) {
  const h = portalHarness((req) => answer(req.method, req.url), [PortalSession, PortalApi, PortalDevicesStore]);
  h.injector.get(PortalSession).signIn({ accessToken: 't', expiresIn: 900, me: { phoneMasked: '010****5678', lang: 'ar', notice: { required: 1, accepted: 1 }, studentCount: 1 } });
  return { h, store: h.injector.get(PortalDevicesStore), session: h.injector.get(PortalSession) };
}

describe('«الأجهزة»', () => {
  it('lists the devices; «تسجيل الخروج» ends one other device', async () => {
    const { h, store } = harness((m) => (m === 'GET' ? structuredClone(DEVICES) : noContent()));
    await store.load();
    expect(store.state()).toBe('ready');
    expect(store.others().map((d) => d.id)).toEqual([7, 5]);
    expect(await store.endOne(7)).toBe(true);
    expect(h.requests.at(-1)!.method + ' ' + h.requests.at(-1)!.url).toBe(`DELETE ${API.portal.session(7)}`);
    expect(store.sessions().map((d) => d.id)).toEqual([9, 5]);
    expect(store.done()).toBe('portal.devices.endedOne');
  });

  it('«تسجيل الخروج من الأجهزة الأخرى» keeps only this device', async () => {
    const { h, store } = harness((m) => (m === 'GET' ? structuredClone(DEVICES) : noContent()));
    await store.load();
    expect(await store.endOthers()).toBe(true);
    expect(h.requests.at(-1)!.method + ' ' + h.requests.at(-1)!.url).toBe(`DELETE ${API.portal.sessions}`);
    expect(store.sessions().map((d) => d.id)).toEqual([9]);
    expect(store.others()).toEqual([]);
  });

  it('a failed action says why and changes nothing; one action at a time', async () => {
    const { store } = harness((m) => (m === 'GET' ? structuredClone(DEVICES) : offline()));
    await store.load();
    const first = store.endOthers();
    expect(await store.endOne(7)).toBe(false); // busy
    expect(await first).toBe(false);
    expect(store.error()).toMatchObject({ key: 'portal.errors.offline' });
    expect(store.sessions()).toHaveLength(3);
    expect(store.busy()).toBeNull();
  });

  it('a list that cannot load: the problem to draw (offline → retry)', async () => {
    const { store } = harness(() => offline());
    await store.load();
    expect(store.state()).toBe('failed');
    expect(store.problem()).toBe('offline');
    const gone = harness(() => apiError(500, 'internal'));
    await gone.store.load();
    expect(gone.store.problem()).toBe('error');
  });

  it('«تسجيل الخروج من هذا الجهاز» signs out', async () => {
    const { store, session } = harness(() => noContent());
    await store.logout();
    expect(session.state()).toBe('out');
  });

  it('the device icon from its label', () => {
    expect(deviceIcon('Chrome على Windows')).toBe('@tui.monitor');
    expect(deviceIcon('Safari على iPhone')).toBe('@tui.smartphone');
    expect(deviceIcon(null)).toBe('@tui.smartphone');
    // Q1: the label as stored in either language, and as shown in the reader's (localizeDeviceLabel): the same icon
    for (const lang of ['ar', 'en'] as const) {
      for (const [label, icon] of [
        ['Chrome على Windows', '@tui.monitor'], ['Firefox on macOS', '@tui.monitor'], ['Chrome on ChromeOS', '@tui.monitor'], ['Linux', '@tui.monitor'],
        ['Safari on iPhone', '@tui.smartphone'], ['Samsung Internet على Android', '@tui.smartphone'], ['Safari on iPad', '@tui.smartphone'],
        ['تطبيق ECMS Pro على iOS', '@tui.smartphone'], ['ECMS Pro app on Android', '@tui.smartphone'], ['Samsung SM-A546E', '@tui.smartphone'],
      ] as const) {
        expect(deviceIcon(label), label).toBe(icon);
        expect(deviceIcon(localizeDeviceLabel(label, lang)), `${label} (${lang})`).toBe(icon);
      }
    }
  });
});
