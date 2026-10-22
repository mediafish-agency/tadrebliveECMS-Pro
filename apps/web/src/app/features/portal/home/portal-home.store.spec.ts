import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { API, type PortalChild } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalData } from '@ecms/client/portal/portal-data';
import { apiError, offline, portalHarness, type Reply } from '../portal-harness.testing';
import { PortalSession } from '../portal-session';
import { PortalHomeStore } from '@ecms/client/portal/portal-home.store';

const kid = (id: number, name: string): PortalChild => ({ id, code: `S-${id}`, name, grade: 'الثالث الثانوي', via: 'guardian' });
const SECTIONS = { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, balance: false, receipts: false };

function harness(answer: (url: string) => Reply) {
  const h = portalHarness((req) => answer(req.url), [PortalSession, PortalApi, PortalData, PortalHomeStore]);
  h.injector.get(PortalSession).signIn({ accessToken: 't', expiresIn: 900, me: { phoneMasked: '010****5678', lang: 'ar', notice: { required: 1, accepted: 1 }, studentCount: 2 } });
  return { h, store: h.injector.get(PortalHomeStore), data: h.injector.get(PortalData), session: h.injector.get(PortalSession) };
}

describe('/portal «الطلاب»: one guardian sign-in lists every child', () => {
  it('every student of the number gets a card; each card fills with its own overview (a failed one stays a card)', async () => {
    const { store, h } = harness((url) => {
      if (url === API.portal.children) return { children: [kid(1, 'أحمد'), kid(2, 'مريم')], sections: SECTIONS, center: { nameAr: 'م', nameEn: null, logoUrl: null } };
      if (url === API.portal.student(1).overview) return { student: kid(1, 'أحمد'), attendanceRate: 91.6, attended: 22, marked: 24, nextSession: null, sections: SECTIONS };
      return apiError(500, 'internal');
    });
    await store.load();
    expect(store.state()).toBe('ready');
    expect(store.children().map((c) => c.name)).toEqual(['أحمد', 'مريم']);
    expect(store.figures()[1]).toMatchObject({ state: 'ready', o: { attendanceRate: 91.6 } });
    expect(store.figures()[2]).toEqual({ state: 'failed' });
    expect(h.requests.map((r) => r.url)).toEqual([API.portal.children, API.portal.student(1).overview, API.portal.student(2).overview]);
  });

  it('offline: the problem to draw; «إعادة المحاولة» asks again (a failure is never cached)', async () => {
    let fail = true;
    const { store, h } = harness((url) => (fail ? offline() : url === API.portal.children ? { children: [], sections: SECTIONS, center: {} } : {}));
    await store.load();
    expect(store.state()).toBe('failed');
    expect(store.problem()).toBe('offline');
    fail = false;
    await store.load(true);
    expect(store.state()).toBe('ready');
    expect(store.children()).toEqual([]);
    expect(h.requests.filter((r) => r.url === API.portal.children)).toHaveLength(2);
  });
});

describe('PortalData: the shared cache', () => {
  it('the students once per session and language; a new session or language asks again', async () => {
    const { data, h, session } = harness(() => ({ children: [], sections: SECTIONS, center: {} }));
    await data.children();
    await data.children();
    expect(h.requests).toHaveLength(1);
    h.lang.set('en');
    await data.children();
    expect(h.requests).toHaveLength(2);
    session.end('logged_out');
    session.signIn({ accessToken: 't2', expiresIn: 900, me: { phoneMasked: '011****0000', lang: 'ar', notice: { required: 1, accepted: 1 }, studentCount: 1 } });
    await data.children();
    expect(h.requests).toHaveLength(3);
    expect(h.requests.at(-1)!.headers.get('Authorization')).toBe('Bearer t2');
  });
});
