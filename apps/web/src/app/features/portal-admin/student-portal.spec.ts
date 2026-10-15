/**
 * W7 (Phase 4) the student page's «البوابة» panel: who can sign in (masked, the reason when not), the actions each
 * number offers, the login link — ALWAYS an absolute URL on the center's host (`/portal` is another base: never a
 * router link) inside the wa.me message and the QR —, the sessions by number, and the store's flows (second guardians,
 * blocks, links, sign-outs; one action at a time; the panel re-read after each change).
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject } from 'rxjs';
import jsQR from 'jsqr';
import { generate } from 'lean-qr';
import {
  API, PORTAL_LIMITS, portalLoginUrl,
  type PortalAdminSessionDto, type PortalLinkedPhone, type PortalLoginLinkResponse, type PortalStudentAccessDto,
} from '@ecms/shared';
import { PortalAdminApi } from './portal-admin-api';
import { portalQr } from './portal-qr';
import { withPortalLogin } from './site-header';
import {
  LOGIN_LINK_MESSAGE, absoluteLoginUrl, alreadyLinked, contactsFull, identitiesToEnd, ineligibleReason, loginLinkView, maskedPhone, phoneRows,
  relationLabel, sessionGroups,
} from './student-portal.model';
import { StudentPortalStore } from './student-portal.store';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde'; // 43 base64url
const ORIGIN = 'https://demo.ecms.tadreb.live';
const GUARDIAN = '+201012345678';
const STUDENT = '+201112223334';
const MOTHER = '+201551234567';

const phone = (patch: Partial<PortalLinkedPhone> & Pick<PortalLinkedPhone, 'phone' | 'via'>): PortalLinkedPhone => ({
  contactId: null, relation: null, block: null, eligible: true, identity: null, ...patch,
});
function access(phones: PortalLinkedPhone[], patch: Partial<PortalStudentAccessDto> = {}): PortalStudentAccessDto {
  return { studentId: 7, enabled: true, otpAvailable: true, phones, canManage: false, ...patch };
}
const ALL = access([
  phone({ phone: GUARDIAN, via: 'guardian', identity: { id: 31, status: 'active', lastLoginAt: '2026-10-11T18:00:00Z', sessions: 2 } }),
  phone({ phone: STUDENT, via: 'student', eligible: false }),
  phone({ phone: MOTHER, via: 'contact', contactId: 5, relation: 'الأم', eligible: false, block: { id: 9, reason: 'طلب ولي الأمر', at: '2026-10-10T09:00:00Z' } }),
]);

describe('who can sign in', () => {
  it('every number masked on screen (010****5678), Arabic-Indic digits when the user reads them', () => {
    expect(maskedPhone(GUARDIAN)).toBe('010****5678');
    expect(maskedPhone(GUARDIAN, 'arab')).toBe('٠١٠****٥٦٧٨');
    expect(maskedPhone(GUARDIAN)).not.toContain('1234');
  });

  it('the reason a number does not see the student: its block, the center\'s rule for its kind, else the status', () => {
    const s = { allowGuardians: true, allowStudents: false };
    expect(ineligibleReason(ALL.phones[0]!, s)).toBeNull();
    expect(ineligibleReason(ALL.phones[1]!, s)).toBe('students_off');
    expect(ineligibleReason(ALL.phones[2]!, s)).toBe('blocked');
    expect(ineligibleReason(phone({ phone: GUARDIAN, via: 'guardian', eligible: false }), { allowGuardians: false, allowStudents: true })).toBe('guardians_off');
    expect(ineligibleReason(phone({ phone: STUDENT, via: 'student', eligible: false }), { allowGuardians: true, allowStudents: true })).toBe('status');
    expect(ineligibleReason(phone({ phone: STUDENT, via: 'student', eligible: false }), null)).toBe('status');
  });

  it('the actions of each row: a link only for a number that sees the student; block / unblock; remove a second guardian', () => {
    const rows = phoneRows(ALL, { allowGuardians: true, allowStudents: false });
    expect(rows.map((r) => [r.index, r.canLink, r.canBlock, r.canUnblock, r.canRemove, r.canEndSessions])).toEqual([
      [0, true, true, false, false, true],
      [1, false, true, false, false, false],
      [2, false, false, true, true, false],
    ]);
    // a blocked number is never "eligible", whatever the server's flag says
    const odd = phoneRows(access([phone({ phone: GUARDIAN, via: 'guardian', eligible: true, block: { id: 1, reason: null, at: '2026-10-10T09:00:00Z' } })]), null);
    expect(odd[0]).toMatchObject({ eligible: false, canLink: false, canUnblock: true, reason: null });
  });

  it('the relation: the guardian\'s raw guardian_relation key translated; a second guardian\'s text as typed', () => {
    expect(relationLabel('father')).toEqual({ ar: 'أب', en: 'Father' });
    expect(relationLabel('grandparent')).toEqual({ ar: 'جد / جدة', en: 'Grandparent' });
    expect(relationLabel('الأم')).toEqual({ ar: 'الأم', en: 'الأم' });
    expect(relationLabel(null)).toBeNull();
    expect(relationLabel('  ')).toBeNull();
  });

  it('second guardians: at most four; a number already linked adds nothing', () => {
    const four = access(Array.from({ length: PORTAL_LIMITS.maxContactsPerStudent }, (_, i) => phone({ phone: `+20101234567${i}`, via: 'contact', contactId: i + 1 })));
    expect(contactsFull(four)).toBe(true);
    expect(contactsFull(ALL)).toBe(false);
    expect(alreadyLinked(ALL, MOTHER)).toBe(true);
    expect(alreadyLinked(ALL, '+201099999999')).toBe(false);
  });
});

describe('the login link: an ABSOLUTE URL, sent through wa.me and drawn as a QR', () => {
  const abs = portalLoginUrl(ORIGIN, TOKEN);

  it('the API\'s absolute URL is kept; a relative one is made absolute on the page\'s own origin; anything else is refused', () => {
    expect(abs).toBe(`${ORIGIN}/portal/login#t=${TOKEN}`);
    expect(absoluteLoginUrl(abs, 'https://other.example')).toBe(abs);
    expect(absoluteLoginUrl(`/portal/login#t=${TOKEN}`, ORIGIN)).toBe(abs);
    expect(absoluteLoginUrl(`https://academy.example.com/portal/login#t=${TOKEN}`, ORIGIN)).toBe(`https://academy.example.com/portal/login#t=${TOKEN}`);
    for (const bad of [`${ORIGIN}/admin/portal/login#t=${TOKEN}`, `${ORIGIN}/portal/login?t=${TOKEN}`, `${ORIGIN}/portal/login#t=short`, `javascript:alert(1)//portal/login#t=${TOKEN}`, '']) {
      expect(absoluteLoginUrl(bad, ORIGIN), bad).toBeNull();
    }
  });

  it('the message carries the absolute link (the API\'s own, else the MSA fallback) and the wa.me link sends it to that number', () => {
    const res: PortalLoginLinkResponse = { url: abs, expiresAt: '2026-10-13T10:00:00Z', message: `رابط الدخول إلى بوابة مركز النور: ${abs}` };
    const v = loginLinkView(res, GUARDIAN, ORIGIN, 'مركز النور')!;
    expect(v.url).toBe(abs);
    expect(v.message).toBe(res.message);
    expect(v.waHref).toBe(`https://wa.me/201012345678?text=${encodeURIComponent(res.message)}`);
    expect(decodeURIComponent(v.waHref!.split('?text=')[1]!)).toContain(`https://demo.ecms.tadreb.live/portal/login#t=${TOKEN}`);

    // a message without the absolute link (or a relative url) → the Arabic fallback with the absolute link
    const rel = loginLinkView({ ...res, url: `/portal/login#t=${TOKEN}`, message: 'رابط: /portal/login' }, GUARDIAN, ORIGIN, 'مركز النور')!;
    expect(rel.url).toBe(abs);
    expect(rel.message).toContain(abs);
    expect(rel.message).toContain('مركز النور');
    expect(rel.message).toContain(String(PORTAL_LIMITS.loginLinkTtlHours));
    expect(rel.message.startsWith(LOGIN_LINK_MESSAGE.ar.slice(0, 10))).toBe(true);
    expect(rel.message).not.toMatch(/\{\{|مش |ده |اللي/);
    expect(loginLinkView({ ...res, url: '/s/abc' }, GUARDIAN, ORIGIN, 'x')).toBeNull();
  });

  it('the QR encodes exactly the absolute link (decoded back with jsQR), an SVG data URL with its quiet zone', () => {
    const qr = portalQr(abs);
    expect(qr.src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const svg = Buffer.from(qr.src.replace(/^data:image\/svg\+xml;base64,/, ''), 'base64').toString('utf8');
    expect(svg).not.toMatch(/<script|style=|on[a-z]+=/i);
    expect(svg).toContain(`viewBox="-4 -4 ${qr.modules + 8} ${qr.modules + 8}"`);
    // draw the same code on a white RGBA canvas (8 px a module, 4 modules of quiet zone) and read it back
    const code = generate(abs);
    const scale = 8;
    const size = (code.size + 8) * scale;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < code.size; y++) for (let x = 0; x < code.size; x++) {
      if (!code.get(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const o = (((y + 4) * scale + dy) * size + (x + 4) * scale + dx) * 4;
        data[o] = data[o + 1] = data[o + 2] = 0;
      }
    }
    expect(jsQR(data, size, size)?.data).toBe(abs);
  });
});

describe('the sessions', () => {
  const s = (identityId: number, phoneE164: string, lastUsedAt: string | null, createdAt = '2026-10-01T10:00:00Z'): PortalAdminSessionDto =>
    ({ identityId, phone: phoneE164, deviceLabel: null, createdAt, lastUsedAt });

  it('by number, the most recently used first; each number\'s devices newest first', () => {
    const groups = sessionGroups([s(31, GUARDIAN, '2026-10-10T10:00:00Z'), s(40, MOTHER, '2026-10-12T10:00:00Z'), s(31, GUARDIAN, '2026-10-11T10:00:00Z')]);
    expect(groups.map((g) => [g.identityId, g.sessions.length, g.lastUsedAt])).toEqual([[40, 1, '2026-10-12T10:00:00Z'], [31, 2, '2026-10-11T10:00:00Z']]);
    expect(groups[1]!.sessions[0]!.lastUsedAt).toBe('2026-10-11T10:00:00Z');
    expect(sessionGroups([])).toEqual([]);
  });

  it('«تسجيل الخروج من جميع الأجهزة» of the student signs out every number with a live session', () => {
    expect(identitiesToEnd(ALL, [s(40, MOTHER, null)])).toEqual([31, 40]);
    expect(identitiesToEnd(null, [])).toEqual([]);
  });
});

describe('the website builder\'s header switch', () => {
  const header = { nav: [], cta: null, staffLogin: true };
  it('on = portalLogin true; off drops the key again (or false when stored), so on → off is no change', () => {
    expect(withPortalLogin(header, true, header)).toEqual({ ...header, portalLogin: true });
    expect(withPortalLogin({ ...header, portalLogin: true }, false, header)).toEqual(header);
    expect(withPortalLogin({ ...header, portalLogin: true }, false, { ...header, portalLogin: false })).toEqual({ ...header, portalLogin: false });
  });
});

/** The store over a hand-answered HttpClient. */
function harness() {
  const calls: { method: string; url: string; body?: unknown; opts?: { params?: { get(k: string): string | null } }; res: Subject<unknown> }[] = [];
  const req = (method: string) => vi.fn((url: string, a?: unknown, b?: unknown) => {
    const res = new Subject<unknown>();
    const withBody = method === 'POST' || method === 'PUT';
    calls.push({ method, url, body: withBody ? a : undefined, opts: (withBody ? b : a) as never, res });
    return res;
  });
  const http = { get: req('GET'), post: req('POST'), put: req('PUT'), delete: req('DELETE') };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, PortalAdminApi, StudentPortalStore] });
  const store = runInInjectionContext(injector, () => injector.get(StudentPortalStore));
  const answer = (i: number, body: unknown) => {
    calls[i]!.res.next(body);
    calls[i]!.res.complete();
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  /** answer every pending call in order with what `by(url, method)` gives */
  const settle = async (by: (c: { method: string; url: string }) => unknown) => {
    for (let n = 0; n < 20; n++) {
      await tick();
      const open = calls.filter((c) => !c.res.closed && !(c as { done?: boolean }).done);
      if (!open.length) return;
      for (const c of open) {
        (c as { done?: boolean }).done = true;
        c.res.next(by(c));
        c.res.complete();
      }
    }
  };
  return { store, calls, answer, tick, settle };
}

const serve = (dto: PortalStudentAccessDto, sessions: PortalAdminSessionDto[] = []) => (c: { method: string; url: string }) =>
  c.url === API.portalAdmin.student(7) ? dto : c.url === API.portalAdmin.settings ? { allowGuardians: true, allowStudents: false } : c.url === API.portalAdmin.sessions ? sessions : null;

describe('StudentPortalStore: the panel\'s flows', () => {
  it('loads the student\'s access, the settings (for the reasons) and the sessions of its numbers', async () => {
    const h = harness();
    const p = h.store.load(7);
    await h.settle(serve(ALL));
    await p;
    expect(h.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${API.portalAdmin.student(7)}`, `GET ${API.portalAdmin.settings}`, `GET ${API.portalAdmin.sessions}`,
    ]);
    expect(h.calls[2]!.opts!.params!.get('studentId')).toBe('7');
    expect(h.store.rows().map((r) => r.reason)).toEqual([null, 'students_off', 'blocked']);
  });

  it('a second guardian: POST contacts (E.164, the relation or null), then the panel is read again', async () => {
    const h = harness();
    const p = h.store.load(7);
    await h.settle(serve(ALL));
    await p;
    const add = h.store.addContact('+201001112223', '  ');
    await h.tick();
    expect(h.calls[3]).toMatchObject({ method: 'POST', url: API.portalAdmin.contacts, body: { studentId: 7, phone: '+201001112223', relation: null } });
    expect(h.store.busy()).toBe('contact:add');
    expect(await h.store.block(GUARDIAN, null)).toBeUndefined(); // one action at a time
    await h.settle(serve(ALL));
    expect(await add).toBe(true);
    expect(h.calls[4]).toMatchObject({ method: 'GET', url: API.portalAdmin.student(7) });
    expect(h.store.busy()).toBeNull();
  });

  it('«منع الوصول» / «إلغاء المنع» / «إزالة»: the right routes, the reason trimmed, the panel (and sessions) re-read', async () => {
    const h = harness();
    const p = h.store.load(7);
    await h.settle(serve(ALL));
    await p;
    const b = h.store.block(GUARDIAN, ' طلب ولي الأمر ');
    await h.settle(serve(ALL));
    expect(await b).toBe(true);
    expect(h.calls.slice(3).map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${API.portalAdmin.blocks}`, `GET ${API.portalAdmin.student(7)}`, `GET ${API.portalAdmin.sessions}`,
    ]);
    expect(h.calls[3]!.body).toEqual({ studentId: 7, phone: GUARDIAN, reason: 'طلب ولي الأمر' });
    const u = h.store.unblock(9);
    await h.settle(serve(ALL));
    expect(await u).toBe(true);
    expect(h.calls[6]).toMatchObject({ method: 'DELETE', url: API.portalAdmin.block(9) });
    const r = h.store.removeContact(5);
    await h.settle(serve(ALL));
    expect(await r).toBe(true);
    expect(h.calls[8]).toMatchObject({ method: 'DELETE', url: API.portalAdmin.contact(5) });
  });

  it('«إرسال رابط الدخول»: POST links for this student and number; the answer is the caller\'s to show', async () => {
    const h = harness();
    const p = h.store.load(7);
    await h.settle(serve(ALL));
    await p;
    const link = h.store.issueLink(GUARDIAN);
    expect(h.calls[3]).toMatchObject({ method: 'POST', url: API.portalAdmin.links, body: { studentId: 7, phone: GUARDIAN } });
    const res = { url: portalLoginUrl(ORIGIN, TOKEN), expiresAt: '2026-10-13T10:00:00Z', message: 'x' };
    h.answer(3, res);
    expect(await link).toEqual(res);
  });

  it('sign-outs: one number (DELETE its identity\'s sessions), then every number of the student with a live session', async () => {
    const h = harness();
    const sessions = [{ identityId: 40, phone: MOTHER, deviceLabel: null, createdAt: '2026-10-01T10:00:00Z', lastUsedAt: null }];
    const p = h.store.load(7);
    await h.settle(serve(ALL, sessions));
    await p;
    expect(h.store.endable()).toEqual([31, 40]);
    const one = h.store.endIdentity(31);
    await h.settle(serve(ALL, sessions));
    expect(await one).toBe(true);
    expect(h.calls[3]).toMatchObject({ method: 'DELETE', url: API.portalAdmin.identitySessions(31) });
    const all = h.store.endAll();
    await h.settle(serve(ALL, sessions));
    expect(await all).toBe(2);
    expect(h.calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([
      API.portalAdmin.identitySessions(31), API.portalAdmin.identitySessions(31), API.portalAdmin.identitySessions(40),
    ]);
  });

  it('a refused action frees the panel for the next one and reaches the caller', async () => {
    const h = harness();
    const p = h.store.load(7);
    await h.settle(serve(ALL));
    await p;
    const add = h.store.addContact(MOTHER, null);
    await h.tick();
    h.calls[3]!.res.error({ status: 409, error: { code: 'portal_contact_exists' } });
    await expect(add).rejects.toMatchObject({ status: 409 });
    expect(h.store.busy()).toBeNull();
  });
});
