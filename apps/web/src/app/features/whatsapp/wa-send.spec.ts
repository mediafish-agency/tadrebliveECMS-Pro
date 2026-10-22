/**
 * W1 (Phase 5) one-click send: the fallback matrix of POST API.reminders.send (every 409, opted out, any other error),
 * the per-click key, the status chip and how it moves (the `wa_status` stream, GET API.reminders.delivery, a resend),
 * the tab's memory — and that a center without WhatsApp Business gets exactly today's flow (no request at all).
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { DOCUMENT, Injector, runInInjectionContext, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { TranslocoService } from '@jsverse/transloco';
import { Subject, of, throwError } from 'rxjs';
import {
  API, WA_SEND_KINDS, clientKeySchema, waAllLink,
  type ReminderLastWa, type ReminderSendRequest, type WaBootFlags, type WaMessageStatus, type WaSendKind, type WaStatusEvent,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { IS_DESKTOP_APP } from '../../core/context/desktop-shell';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import {
  adoptLastWa, applyDelivery, chipView, deliveryBatches, newClientKey, newestDelivery, parseDeliveries, sendFailure, serializeDeliveries, sheetLastWa,
  waMemoryKey, withStatus, type WaDelivery, type WaSendItem,
} from './wa-send.model';
import { WaSendService } from './wa-send.service';

const conflict = (code: string, details?: Record<string, unknown>) => ({ status: 409, error: { statusCode: 409, code, ...(details ? { details } : {}) } });

describe('the fallback matrix (sendFailure)', () => {
  it('opted out: a message, never a fallback; recently sent: «إرسال مرة أخرى» (with the time when given)', () => {
    expect(sendFailure(conflict('wa_opted_out'))).toEqual({ kind: 'opted_out' });
    expect(sendFailure(conflict('wa_recently_sent', { sentAt: '2026-10-15T08:00:00Z' }))).toEqual({ kind: 'recent', sentAt: '2026-10-15T08:00:00Z' });
    expect(sendFailure(conflict('wa_recently_sent'))).toEqual({ kind: 'recent', sentAt: null });
  });

  it('every other refusal falls back to wa.me + /log — the whole center, the kind, or the message', () => {
    for (const code of ['wa_daily_cap', 'wa_paused', 'wa_unavailable', 'wa_not_configured']) {
      expect(sendFailure(conflict(code)), code).toEqual({ kind: 'link', scope: 'all', code });
    }
    for (const code of ['wa_use_link', 'wa_template_not_approved']) expect(sendFailure(conflict(code)), code).toEqual({ kind: 'link', scope: 'kind', code });
    for (const code of ['wa_no_number', 'wa_window_closed', 'forbidden', 'subscription_read_only', 'internal']) {
      expect(sendFailure({ status: 422, error: { code } }), code).toEqual({ kind: 'link', scope: 'item', code });
    }
    // offline / a proxy's HTML page / nothing at all
    expect(sendFailure({ status: 0, error: { type: 'error' } })).toEqual({ kind: 'link', scope: 'item', code: null });
    expect(sendFailure({ status: 502, error: '<html>' })).toEqual({ kind: 'link', scope: 'item', code: null });
    expect(sendFailure(null)).toEqual({ kind: 'link', scope: 'item', code: null });
  });
});

describe('the status chip', () => {
  it('each status: its text key, icon and tone; only a failed message offers «إعادة الإرسال»', () => {
    const states = ['pending', 'accepted', 'sent', 'delivered', 'read', 'failed', 'opted_out'] as const;
    const v = Object.fromEntries(states.map((s) => [s, chipView(s)]));
    expect(states.map((s) => v[s]!.labelKey)).toEqual(states.map((s) => `whatsapp.send.status.${s}`));
    expect(states.filter((s) => v[s]!.canResend)).toEqual(['failed']);
    expect(v['delivered']!.icon).toBe('@tui.check-check');
    expect(v['read']).toMatchObject({ icon: '@tui.check-check', tone: 'info' });
    expect(v['failed']!.tone).toBe('bad');
    expect(v['opted_out']!.tone).toBe('warn');
  });

  it('a status only moves up: a late «sent» never undoes «read»; «failed» beats all', () => {
    const d: WaDelivery = { logId: 1, messageId: 9, status: 'pending', at: '2026-10-15T08:00:00Z', errorCode: null };
    const path: WaMessageStatus[] = ['accepted', 'sent', 'delivered', 'read'];
    let cur = d;
    for (const s of path) {
      cur = withStatus(cur, s);
      expect(cur.status).toBe(s);
    }
    expect(withStatus(cur, 'sent')).toBe(cur);
    expect(withStatus(cur, 'delivered').status).toBe('read');
    expect(withStatus(withStatus(d, 'sent'), 'failed', 131026)).toMatchObject({ status: 'failed', errorCode: 131026 });
    expect(withStatus(d, 'bogus' as WaMessageStatus)).toBe(d);
  });

  it('the delivery list is applied by log row (the same message only), asked in calls of ≤ 100, final ones never again', () => {
    const map = new Map<string, WaDelivery>([
      ['a', { logId: 1, messageId: 11, status: 'sent', at: '2026-10-15T08:00:00Z', errorCode: null }],
      ['b', { logId: 2, messageId: 12, status: 'pending', at: '2026-10-15T08:01:00Z', errorCode: null }],
      ['c', { logId: 3, messageId: 13, status: 'read', at: '2026-10-15T08:02:00Z', errorCode: null }],
      ['portal', { logId: 0, messageId: 14, status: 'sent', at: '2026-10-15T08:03:00Z', errorCode: null }],
    ]);
    expect(deliveryBatches(map)).toEqual([[1, 2]]);
    const next = applyDelivery(map, [
      { logId: 1, messageId: 11, status: 'delivered', errorCode: null, at: '' },
      { logId: 2, messageId: 99, status: 'read', errorCode: null, at: '' }, // another message of that row (a resend elsewhere)
    ]);
    expect(next.get('a')!.status).toBe('delivered');
    expect(next.get('b')!.status).toBe('pending');
    const many = new Map([...Array(230).keys()].map((i) => [`k${i}`, { logId: i + 1, messageId: i + 1, status: 'sent' as const, at: '', errorCode: null }]));
    expect(deliveryBatches(many).map((b) => b.length)).toEqual([100, 100, 30]);
  });

  it('the per-click key is what the API accepts, and new each time', () => {
    const a = newClientKey();
    expect(clientKeySchema.safeParse(a).success).toBe(true);
    expect(newClientKey()).not.toBe(a);
  });

  it('the tab\'s memory: ids and statuses only, newest first, malformed rows dropped', () => {
    const map = new Map<string, WaDelivery>([
      ['absence:1:5', { logId: 7, messageId: 70, status: 'delivered', at: '2026-10-15T09:00:00Z', errorCode: null }],
      ['due:2', { logId: 8, messageId: 80, status: 'failed', at: '2026-10-15T10:00:00Z', errorCode: 131026 }],
    ]);
    const text = serializeDeliveries(map);
    expect(text).not.toMatch(/\+20|wa\.me|message/);
    expect([...parseDeliveries(text)]).toEqual([...map].reverse());
    expect(parseDeliveries(JSON.stringify([['x', 'one', 2, 'sent', 'now'], ['y', 1, 2, 'nope', 'now'], 'z', ['ok', 1, 2, 'read', 'now']])).size).toBe(1);
    expect(parseDeliveries('{').size).toBe(0);
    expect(parseDeliveries(null).size).toBe(0);
    const big = new Map([...Array(260).keys()].map((i) => [`k${i}`, { logId: i + 1, messageId: i + 1, status: 'sent' as const, at: `2026-10-15T08:${String(i % 60).padStart(2, '0')}:00Z`, errorCode: null }]));
    expect(parseDeliveries(serializeDeliveries(big)).size).toBe(200);
  });
});

/* ================================================================ WaSendService over hand-made dependencies */

const flags = (kinds: Partial<Record<WaSendKind, 'api' | 'link'>> = {}, patch: Partial<WaBootFlags> = {}): WaBootFlags => ({
  available: true, active: true, paused: false, chat: false, kinds: { ...waAllLink(), ...kinds }, ...patch,
});

const item = (patch: Partial<WaSendItem> = {}): WaSendItem => ({
  key: 'absence:7:42', kind: 'absence', studentId: 7, phone: '+201001234567', message: 'نحيط سيادتكم علمًا…', link: 'https://wa.me/201001234567?text=x',
  ref: { sessionId: 42, date: '2026-10-15' }, ...patch,
});

interface HarnessOptions {
  whatsapp?: WaBootFlags | null;
  desktop?: boolean;
  /** what window.open returns (null = the browser kept the tab closed) */
  opened?: boolean;
  storage?: Map<string, string>;
  confirm?: boolean;
  /** the `whatsapp` scope's texts arrived (else t() answers the key itself, as Transloco does for a missing key) */
  translated?: boolean;
}

function harness(o: HarnessOptions = {}) {
  const posts: { url: string; body: ReminderSendRequest }[] = [];
  const gets: { url: string; params: Record<string, string> }[] = [];
  const replies: (() => unknown)[] = [];
  const deliveries: unknown[] = [];
  const http = {
    post: vi.fn((url: string, body: ReminderSendRequest) => {
      posts.push({ url, body });
      const r = replies.shift();
      return r ? r() as never : of({ logId: posts.length, messageId: 100 + posts.length, status: 'pending', replayed: false });
    }),
    get: vi.fn((url: string, opts: { params: Record<string, string> }) => {
      gets.push({ url, params: opts.params });
      return of(deliveries.shift() ?? { items: [] });
    }),
  };
  const whatsapp = signal<WaBootFlags | null>(o.whatsapp === undefined ? flags({ absence: 'api', due: 'api', exam: 'api' }) : o.whatsapp);
  const status$ = new Subject<WaStatusEvent>();
  const store = o.storage ?? new Map<string, string>();
  const sessionStorage = {
    getItem: vi.fn((k: string) => store.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
  };
  const open = vi.fn((_url: string, _target?: string, _features?: string) => (o.opened === false ? null : ({ opener: {} } as unknown as Window)));
  const toast = { error: vi.fn(), info: vi.fn(), success: vi.fn() };
  const confirm = { ask: vi.fn(async () => o.confirm ?? true) };
  const i18n = {
    t: (k: string, p?: Record<string, unknown>) => `${o.translated ? 'TX:' : ''}${p ? `${k} ${JSON.stringify(p)}` : k}`, l: (x: { ar: string }) => x?.ar ?? '',
    lang: () => 'ar', locale: () => 'ar-EG-u-nu-latn', numerals: () => 'latn',
  };
  const load = vi.fn(() => of({}));
  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: AppContext, useValue: { whatsapp } },
      { provide: NotificationsStore, useValue: { waStatus$: status$.asObservable() } },
      { provide: ConfirmService, useValue: confirm },
      { provide: Toast, useValue: toast },
      { provide: I18nService, useValue: i18n },
      { provide: AuthService, useValue: { user: () => ({ id: 5 }) } },
      { provide: DOCUMENT, useValue: { defaultView: { open, sessionStorage } } },
      { provide: IS_DESKTOP_APP, useValue: o.desktop ?? false },
      { provide: TranslocoService, useValue: { load } },
      WaSendService,
    ],
  });
  const wa = runInInjectionContext(injector, () => injector.get(WaSendService));
  return { wa, posts, gets, replies, deliveries, http, whatsapp, status$, store, open, toast, confirm, load };
}

describe('WaSendService: a center without WhatsApp Business gets exactly today\'s flow', () => {
  it('not available (no boot flags): every kind is a wa.me link, refresh() asks nothing, reads no storage', async () => {
    const h = harness({ whatsapp: null });
    expect(h.wa.available()).toBe(false);
    for (const kind of WA_SEND_KINDS) expect(h.wa.mode({ key: `${kind}:1`, kind })).toBe('link');
    await h.wa.refresh();
    expect(h.http.get).not.toHaveBeenCalled();
    expect(h.http.post).not.toHaveBeenCalled();
    expect(h.load).not.toHaveBeenCalled();
    expect(h.store.size).toBe(0);
    expect(h.wa.chip('absence:7:42')).toBeNull();
  });

  it('available but not active, or paused: every kind is a link; active: only the kinds whose template is approved', () => {
    const h = harness({ whatsapp: flags({ absence: 'api' }, { active: false }) });
    expect(h.wa.mode(item())).toBe('link');
    h.whatsapp.set(flags({ absence: 'api' }, { active: false, paused: true }));
    expect(h.wa.mode(item())).toBe('link');
    h.whatsapp.set(flags({ absence: 'api' }));
    expect(h.wa.mode(item())).toBe('api');
    expect(h.wa.mode(item({ key: 'due:7', kind: 'due' }))).toBe('link');
  });
});

describe('WaSendService: «إرسال» through the center\'s number', () => {
  it('posts the kind, the student, the ref and a fresh key — never a text or a number — and the chip shows the status', async () => {
    const h = harness();
    const log = vi.fn();
    expect(await h.wa.send(item(), log)).toBe('sent');
    expect(h.posts).toHaveLength(1);
    const { url, body } = h.posts[0]!;
    expect(url).toBe(API.reminders.send);
    expect(Object.keys(body).sort()).toEqual(['clientKey', 'kind', 'ref', 'studentId']);
    expect(body).toMatchObject({ kind: 'absence', studentId: 7, ref: { sessionId: 42, date: '2026-10-15' } });
    expect(clientKeySchema.safeParse(body.clientKey).success).toBe(true);
    expect(log).not.toHaveBeenCalled(); // no wa.me, no /log
    expect(h.open).not.toHaveBeenCalled();
    expect(h.wa.chip('absence:7:42')).toBe('pending');
    expect(h.wa.delivery('absence:7:42')).toMatchObject({ logId: 1, messageId: 101 });
    // a second click is a second key
    await h.wa.send(item(), log);
    expect(h.posts[1]!.body.clientKey).not.toBe(body.clientKey);
  });

  it('a click while the same message is being sent does nothing; a message without a link is never sent', async () => {
    const h = harness();
    const later = new Subject<unknown>();
    h.replies.push(() => later);
    const first = h.wa.send(item(), vi.fn());
    expect(h.wa.busy('absence:7:42')).toBe(true);
    expect(await h.wa.send(item(), vi.fn())).toBe('busy');
    later.next({ logId: 3, messageId: 30, status: 'accepted', replayed: false });
    later.complete();
    expect(await first).toBe('sent');
    expect(h.wa.busy('absence:7:42')).toBe(false);
    expect(await h.wa.send(item({ link: null }), vi.fn())).toBe('blocked');
    expect(await h.wa.send(item({ phone: null }), vi.fn())).toBe('blocked');
    expect(h.posts).toHaveLength(1);
  });

  it('409 wa_use_link: wa.me opens at once and the screen records it (today\'s /log); that kind is a link from now on', async () => {
    const h = harness();
    h.replies.push(() => throwError(() => conflict('wa_use_link', { kind: 'absence' })));
    const log = vi.fn();
    expect(await h.wa.send(item(), log)).toBe('link');
    expect(h.open).toHaveBeenCalledWith('https://wa.me/201001234567?text=x', '_blank');
    expect(log).toHaveBeenCalledTimes(1);
    expect(h.toast.info).toHaveBeenCalledWith('whatsapp.send.fellBack');
    expect(h.wa.mode(item({ key: 'absence:8:42', studentId: 8 }))).toBe('link');
    expect(h.wa.mode(item({ key: 'due:8', kind: 'due' }))).toBe('api');
    expect(h.wa.chip('absence:7:42')).toBeNull();
  });

  it('409 wa_daily_cap / wa_paused: every kind falls back for the rest of the session', async () => {
    for (const code of ['wa_daily_cap', 'wa_paused']) {
      const h = harness();
      h.replies.push(() => throwError(() => conflict(code)));
      const log = vi.fn();
      expect(await h.wa.send(item(), log), code).toBe('link');
      expect(log).toHaveBeenCalledTimes(1);
      for (const kind of WA_SEND_KINDS) expect(h.wa.mode({ key: `${kind}:9`, kind }), `${code} ${kind}`).toBe('link');
    }
  });

  it('any other refusal the API answered (500 internal, 422): that message falls back alone', async () => {
    for (const err of [{ status: 500, error: { code: 'internal' } }, { status: 422, error: { code: 'wa_no_number' } }]) {
      const h = harness();
      h.replies.push(() => throwError(() => err));
      const log = vi.fn();
      expect(await h.wa.send(item(), log)).toBe('link');
      expect(log).toHaveBeenCalledTimes(1);
      expect(h.wa.mode(item())).toBe('link');
      expect(h.wa.mode(item({ key: 'absence:8:42', studentId: 8 }))).toBe('api');
    }
  });

  // R5: an answer that never came (offline, a gateway timeout, a proxy's page) is NOT a refusal — the server may have
  // queued the message; wa.me on top of it is a second message to the guardian, from a staff member's own phone
  it('the answer was lost (offline / 504 / not the API\'s): the SAME clientKey is asked again; its replay is the send — no wa.me', async () => {
    for (const lost of [{ status: 0, error: null }, { status: 504, error: '<html>Gateway Timeout</html>' }, { status: 502, error: null }]) {
      const h = harness();
      h.replies.push(() => throwError(() => lost));
      h.replies.push(() => of({ logId: 9, messageId: 90, status: 'pending', replayed: true }));
      const log = vi.fn();
      expect(await h.wa.send(item(), log), JSON.stringify(lost)).toBe('sent');
      expect(h.posts).toHaveLength(2);
      expect(h.posts[1]!.body).toEqual(h.posts[0]!.body);
      expect(log).not.toHaveBeenCalled();
      expect(h.open).not.toHaveBeenCalled();
      expect(h.wa.delivery('absence:7:42')).toMatchObject({ logId: 9, messageId: 90 });
    }
  });

  it('lost twice: nothing opens and nothing is recorded (an error toast); the button still sends through the API', async () => {
    const h = harness();
    h.replies.push(() => throwError(() => ({ status: 0, error: null })));
    h.replies.push(() => throwError(() => ({ status: 0, error: null })));
    const log = vi.fn();
    expect(await h.wa.send(item(), log)).toBe('blocked');
    expect(h.posts).toHaveLength(2);
    expect(log).not.toHaveBeenCalled();
    expect(h.open).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(h.wa.busy('absence:7:42')).toBe(false);
    expect(h.wa.mode(item())).toBe('api');
    // the retry answered a refusal: handled like any refusal (here: the kind falls back)
    const g = harness();
    g.replies.push(() => throwError(() => ({ status: 0, error: null })));
    g.replies.push(() => throwError(() => conflict('wa_use_link', { kind: 'absence' })));
    const log2 = vi.fn();
    expect(await g.wa.send(item(), log2)).toBe('link');
    expect(log2).toHaveBeenCalledTimes(1);
  });

  it('a browser that keeps the new tab closed: nothing recorded, the button is the plain wa.me link for one more tap', async () => {
    const h = harness({ opened: false });
    h.replies.push(() => throwError(() => conflict('wa_use_link')));
    const log = vi.fn();
    expect(await h.wa.send(item(), log)).toBe('link_pending');
    expect(log).not.toHaveBeenCalled();
    expect(h.toast.info).toHaveBeenCalledWith('whatsapp.send.clickAgain');
    expect(h.wa.mode(item())).toBe('link');
  });

  it('the desktop app hands wa.me to the system browser (no window comes back) and the send is recorded', async () => {
    const h = harness({ desktop: true, opened: false });
    h.replies.push(() => throwError(() => conflict('wa_use_link')));
    const log = vi.fn();
    expect(await h.wa.send(item(), log)).toBe('link');
    expect(h.open).toHaveBeenCalledWith('https://wa.me/201001234567?text=x', '_blank', 'noopener,noreferrer');
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('409 wa_opted_out: a clear message, nothing opened, nothing recorded; the chip says so and the queue skips it', async () => {
    const h = harness();
    h.replies.push(() => throwError(() => conflict('wa_opted_out')));
    const log = vi.fn();
    expect(await h.wa.send(item(), log)).toBe('opted_out');
    expect(h.open).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    // the scope's text, or the shared WA_ERRORS one when it could not be loaded
    expect(h.toast.error).toHaveBeenCalledWith({ message: 'طلب صاحب هذا الرقم إيقاف الرسائل.' });
    const t = harness({ translated: true });
    t.replies.push(() => throwError(() => conflict('wa_opted_out')));
    await t.wa.send(item(), vi.fn());
    expect(t.toast.error).toHaveBeenCalledWith({ message: 'TX:whatsapp.send.optedOut' });
    expect(h.wa.chip('absence:7:42')).toBe('opted_out');
    expect(h.wa.isOptedOut('absence:7:42')).toBe(true);
    expect(h.wa.mode(item())).toBe('api'); // no fallback to wa.me
  });

  it('409 wa_recently_sent: «إرسال مرة أخرى» resends with force; declined: nothing more', async () => {
    const yes = harness({ confirm: true });
    yes.replies.push(() => throwError(() => conflict('wa_recently_sent', { sentAt: '2026-10-15T08:00:00Z' })));
    expect(await yes.wa.send(item(), vi.fn())).toBe('sent');
    expect(yes.confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'whatsapp.send.recentTitle', confirmText: 'whatsapp.send.again' }));
    expect(yes.posts.map((p) => p.body.force)).toEqual([undefined, true]);
    expect(yes.posts[0]!.body.clientKey).not.toBe(yes.posts[1]!.body.clientKey);
    expect(yes.open).not.toHaveBeenCalled();

    // while the question is open the message is busy: a second tap does not ask twice
    const open = harness();
    let answer!: (v: boolean) => void;
    open.confirm.ask.mockImplementationOnce(() => new Promise<boolean>((r) => { answer = r; }));
    open.replies.push(() => throwError(() => conflict('wa_recently_sent')));
    const asking = open.wa.send(item(), vi.fn());
    await new Promise((r) => setTimeout(r, 0));
    expect(open.wa.busy('absence:7:42')).toBe(true);
    expect(await open.wa.send(item(), vi.fn())).toBe('busy');
    answer(false);
    expect(await asking).toBe('declined');
    expect(open.wa.busy('absence:7:42')).toBe(false);

    const no = harness({ confirm: false });
    no.replies.push(() => throwError(() => conflict('wa_recently_sent')));
    const log = vi.fn();
    expect(await no.wa.send(item(), log)).toBe('declined');
    expect(no.posts).toHaveLength(1);
    expect(no.open).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('WaSendService: the chip follows the message', () => {
  it('the stream moves it up (pending → sent → delivered → read), never down; another message is not touched', async () => {
    const h = harness();
    await h.wa.send(item(), vi.fn());
    const { messageId, logId } = h.wa.delivery('absence:7:42')!;
    const seen: (string | null)[] = [];
    for (const status of ['sent', 'delivered', 'read', 'sent'] as const) {
      h.status$.next({ messageId, logId, status });
      seen.push(h.wa.chip('absence:7:42'));
    }
    expect(seen).toEqual(['sent', 'delivered', 'read', 'read']);
    h.status$.next({ messageId: 999, logId: null, status: 'failed' });
    expect(h.wa.chip('absence:7:42')).toBe('read');
    // remembered for this tab (ids and statuses)
    expect(parseDeliveries(h.store.get(waMemoryKey(5))!).get('absence:7:42')!.status).toBe('read');
  });

  it('failed → «إعادة الإرسال» sends a NEW message (force) whose chip starts again', async () => {
    const h = harness();
    await h.wa.send(item(), vi.fn());
    const first = h.wa.delivery('absence:7:42')!;
    h.status$.next({ messageId: first.messageId, logId: first.logId, status: 'failed' });
    expect(h.wa.chip('absence:7:42')).toBe('failed');
    expect(chipView('failed').canResend).toBe(true);
    expect(await h.wa.resend(item(), vi.fn())).toBe('sent');
    expect(h.posts[1]!.body.force).toBe(true);
    expect(h.wa.chip('absence:7:42')).toBe('pending');
    expect(h.wa.delivery('absence:7:42')!.messageId).not.toBe(first.messageId);
  });

  it('on load: the tab\'s sends come back (after a reload) and GET API.reminders.delivery brings their statuses', async () => {
    const storage = new Map<string, string>();
    const before = harness({ storage });
    await before.wa.send(item(), vi.fn());
    await before.wa.send(item({ key: 'due:7', kind: 'due', ref: { installmentIds: [3] } }), vi.fn());

    const after = harness({ storage }); // a new page load
    after.deliveries.push({ items: [{ logId: 1, messageId: 101, status: 'delivered', errorCode: null, at: '' }, { logId: 2, messageId: 102, status: 'failed', errorCode: 131026, at: '' }] });
    await after.wa.refresh();
    expect(after.load).toHaveBeenCalledWith('whatsapp/ar');
    expect(after.gets).toEqual([{ url: API.reminders.delivery, params: { logIds: '1,2' } }]);
    expect(after.wa.chip('absence:7:42')).toBe('delivered');
    expect(after.wa.chip('due:7')).toBe('failed');
    expect(after.wa.delivery('due:7')!.errorCode).toBe(131026);
    // final statuses are not asked again
    await after.wa.refresh();
    expect(after.gets[1]).toEqual({ url: API.reminders.delivery, params: { logIds: '1' } });
  });

  it('a delivery list that fails keeps the chips as they are', async () => {
    const h = harness();
    await h.wa.send(item(), vi.fn());
    h.http.get.mockImplementationOnce(() => throwError(() => ({ status: 500 })));
    await h.wa.refresh();
    expect(h.wa.chip('absence:7:42')).toBe('pending');
  });

  it('a link sent another way (the portal login link) is tracked by its message id', () => {
    const h = harness();
    h.wa.track('portal_link:7:+201001234567', { messageId: 55, status: 'accepted' });
    h.status$.next({ messageId: 55, logId: null, status: 'delivered' });
    expect(h.wa.chip('portal_link:7:+201001234567')).toBe('delivered');
    expect(deliveryBatches(new Map([['p', h.wa.delivery('portal_link:7:+201001234567')!]]))).toEqual([]);
  });
});

describe('WaSendService: a failed message is sent again on purpose', () => {
  it('a plain «إرسال» of a failed message goes with force (never «recently sent»); the tab counts its sends as sent', async () => {
    const h = harness();
    await h.wa.send(item(), vi.fn());
    const d = h.wa.delivery('absence:7:42')!;
    expect(h.wa.sentAt().get('absence:7:42')).toBe(d.at);
    h.status$.next({ messageId: d.messageId, logId: d.logId, status: 'failed' });
    await h.wa.send(item(), vi.fn());
    expect(h.posts.map((p) => p.body.force)).toEqual([undefined, true]);
    expect(harness({ whatsapp: null }).wa.sentAt().size).toBe(0);
  });
});

describe('sends the lists report (lastWa: another tab, another device, the automatic sends)', () => {
  const last = (logId: number, status: WaMessageStatus = 'sent'): ReminderLastWa => ({ logId, messageId: 500 + logId, status, sentAt: '2026-10-15T08:00:00.000Z' });

  it('adoptLastWa: a newer send replaces the older, the same send only moves up, none = none any more; unchanged = the same map', () => {
    const empty = new Map<string, WaDelivery>();
    const a = adoptLastWa(empty, [['k1', last(3)], ['k2', null], ['k3', undefined]]);
    expect([...a]).toEqual([['k1', { logId: 3, messageId: 503, status: 'sent', at: '2026-10-15T08:00:00.000Z', errorCode: null }]]);
    expect(adoptLastWa(a, [['k1', last(3, 'pending')]])).toBe(a); // a late list never moves it down
    expect(adoptLastWa(a, [['k1', last(3, 'read')]]).get('k1')!.status).toBe('read');
    expect(adoptLastWa(a, [['k1', last(2, 'read')]])).toBe(a); // an older send never replaces a newer one
    expect(adoptLastWa(a, [['k1', last(4, 'pending')]]).get('k1')).toMatchObject({ logId: 4, status: 'pending' });
    expect(adoptLastWa(a, [['k1', null]]).size).toBe(0);
    expect(adoptLastWa(a, [['k1', { ...last(5), status: 'nonsense' as WaMessageStatus }]])).toBe(a);
  });

  it('newestDelivery: the higher log row; the same row keeps the higher status; a tracked link (log 0) stays this tab\'s', () => {
    const d = (logId: number, status: WaMessageStatus): WaDelivery => ({ logId, messageId: logId, status, at: 'x', errorCode: null });
    expect(newestDelivery(undefined, undefined)).toBeNull();
    expect(newestDelivery(d(1, 'sent'), undefined)).toEqual(d(1, 'sent'));
    expect(newestDelivery(undefined, d(1, 'sent'))).toEqual(d(1, 'sent'));
    expect(newestDelivery(d(1, 'read'), d(2, 'pending'))).toEqual(d(2, 'pending'));
    expect(newestDelivery(d(3, 'pending'), d(2, 'read'))).toEqual(d(3, 'pending'));
    expect(newestDelivery(d(2, 'sent'), d(2, 'delivered')).status).toBe('delivered');
    expect(newestDelivery(d(0, 'accepted'), d(9, 'read'))).toEqual(d(0, 'accepted'));
  });

  it('sheetLastWa: each row\'s kinds as reminder keys of the sheet\'s session / exam', () => {
    expect(sheetLastWa(42, [{ studentId: 7, lastWa: { absence: last(1), result: last(2) } }, { studentId: 8 }, { studentId: 9, lastWa: {} }]))
      .toEqual([['a-42-7', last(1)], ['r-42-7', last(2)]]);
  });

  it('WaSendService.adopt: the chip shows a send made elsewhere and follows the stream; never stored, never counted as sent here; nothing while not available', async () => {
    const h = harness();
    h.wa.adopt([['absence:7:42', last(9)]]);
    expect(h.wa.chip('absence:7:42')).toBe('sent');
    expect(h.wa.delivery('absence:7:42')).toMatchObject({ logId: 9, messageId: 509, at: '2026-10-15T08:00:00.000Z' });
    h.status$.next({ messageId: 509, logId: 9, status: 'delivered' });
    expect(h.wa.chip('absence:7:42')).toBe('delivered');
    expect(h.wa.sentAt().size).toBe(0);
    expect(h.store.size).toBe(0);
    // a failed send made elsewhere: «إرسال» here resends it on purpose (force)
    h.status$.next({ messageId: 509, logId: 9, status: 'failed' });
    h.replies.push(() => of({ logId: 10, messageId: 610, status: 'pending', replayed: false }));
    await h.wa.send(item(), vi.fn());
    expect(h.posts[0]!.body.force).toBe(true);
    // this tab's newer send wins; the list saying none removes only the list's own
    expect(h.wa.delivery('absence:7:42')!.logId).toBe(10);
    h.wa.adopt([['absence:7:42', null]]);
    expect(h.wa.chip('absence:7:42')).toBe('pending');
    const off = harness({ whatsapp: null });
    off.wa.adopt([['absence:7:42', last(9)]]);
    expect(off.wa.chip('absence:7:42')).toBeNull();
  });
});
