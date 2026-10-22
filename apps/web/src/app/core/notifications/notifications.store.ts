import { DOCUMENT, DestroyRef, Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { Subject, firstValueFrom } from 'rxjs';
import {
  API, NOTIF_LIMITS, type ChatStreamEvent, type NavBadges, type NotifCategory, type NotifStreamPayloads, type NotificationItem, type NotificationPage,
  type NotificationPoll, type NotificationReadResponse, type WaStatusEvent,
} from '@ecms/shared';
import { AuthService, NoSessionError } from '../auth/auth.service';
import { AppContext } from '../context/app-context';
import { SseParser, readSse, type SseMessage } from '@ecms/client/notifications/sse';

/**
 * In-app notifications: unread count, the latest items, side-menu badge counts and the live connection.
 *
 * Live updates come from `GET API.notifications.stream` (server-sent events over `fetch`, with `Authorization` and
 * `Last-Event-ID`). The access token is checked before every connect (and every request this store makes): when it
 * expires within a minute it is refreshed first, so the stream never answers 401 (an e2e fails on any console error).
 *
 * Reconnects: a network error / closed stream backs off 2 → 4 → 8 → 15 s (±20%); 503 `stream_busy` / 423 polls and
 * tries the stream again after its `details.retryMs` (60 s);
 * 60 s without a byte (the server pings every 25 s) counts as a drop; the browser's `online` event reconnects at once.
 * After 3 failed attempts in a row, or when no `hello` arrives within 10 s (a buffering proxy), the store polls
 * `GET poll?after=<lastId>` every 60 s and retries the stream every 10 minutes. Server events: `reauth` refreshes the
 * token and reconnects, keeping what it has (the server replays what was missed); `bye signed_out` ends the session
 * (the store clears with it, and starts again on the next sign-in), `bye suspended` stops connecting, any other `bye`
 * reconnects after `retryMs` (at least a minute for `limit`, polling meanwhile when the wait is that long). A `badges`
 * hint refetches the counts after 1 s + a random 0–5 s, one request at a time.
 */

export type NotifConnection = 'off' | 'connecting' | 'live' | 'retrying' | 'polling';

/** A read-state change (own action or the `read` stream event from another tab): pages showing rows apply it too. */
export interface NotifReadChange {
  ids?: number[];
  all?: boolean;
  category?: NotifCategory;
}

/** GET API.notifications.list filters */
export interface NotifListQuery {
  before?: number | null;
  limit?: number;
  unread?: boolean;
  category?: NotifCategory | null;
}

export const NOTIF_TIMING = {
  backoffMs: [2_000, 4_000, 8_000, 15_000],
  /** ± fraction applied to every reconnect delay */
  jitter: 0.2,
  /** 503 stream_busy / 423 without a `details.retryMs` */
  busyMs: 60_000,
  /** no byte for this long = a dead stream */
  watchdogMs: 60_000,
  /** the first event must arrive within this */
  helloMs: 10_000,
  pollMs: 60_000,
  /** while polling, try the stream again this often */
  streamRetryMs: 10 * 60_000,
  /** failed attempts in a row before polling */
  maxFailures: 3,
  /** refresh the access token when it expires sooner than this */
  refreshLeadMs: 60_000,
  badgesDebounceMs: 1_000,
  /** + up to this much random delay: a hint reaches every tab of a center at once (one IP behind NAT) */
  badgesJitterMs: 5_000,
  syncDebounceMs: 1_000,
  /** `bye limit` (too many streams): wait at least this long before taking a stream again */
  limitMinMs: 60_000,
  recentMax: 50,
  /** the panel shows this many */
  recentPage: 8,
} as const;

/** The session ended (refresh answered 204 / 401): the store stops and the app goes to the login page. */
export class SessionOverError extends Error {
  override readonly name = 'SessionOverError';
}

/** The engine's outside world (the Angular store passes the real ones; specs pass fakes). */
export interface NotifEngineDeps {
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** the in-memory access token */
  token(): string | null;
  /** refresh the access token; rejects with SessionOverError when there is no session left */
  refresh(): Promise<void>;
  getJson<T>(url: string): Promise<T>;
  postJson<T>(url: string, body: unknown): Promise<T>;
  delete(url: string): Promise<void>;
  /** a new notification while connected (not a replay): toast / desktop popup */
  onLive(item: NotificationItem): void;
  onSessionOver(): void;
  now?(): number;
  random?(): number;
}

type TimerKey = 'retry' | 'poll' | 'streamRetry' | 'watchdog' | 'hello' | 'badges' | 'sync';

/** `exp` of a JWT in ms, or null when the token cannot be read. */
export function jwtExpMs(token: string | null | undefined): number | null {
  const part = token?.split('.')[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const exp = (JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='))) as { exp?: unknown }).exp;
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

const byIdDesc = (a: NotificationItem, b: NotificationItem) => b.id - a.id;

/** The connection + state machine, free of Angular DI (signals work anywhere). */
export class NotifEngine {
  readonly unread = signal(0);
  /** newest first, unique ids, at most NOTIF_TIMING.recentMax */
  readonly recent = signal<NotificationItem[]>([]);
  /** `recent` holds the server's latest page (not only what arrived live) */
  readonly recentLoaded = signal(false);
  readonly badges = signal<NavBadges>({});
  readonly connection = signal<NotifConnection>('off');
  /** every notification this tab learns about after start (live, replayed or polled), once */
  readonly arrivals$ = new Subject<NotificationItem>();
  readonly reads$ = new Subject<NotifReadChange>();
  readonly removed$ = new Subject<number>();
  /**
   * Phase 5: the inbox's thin `chat {c, k}` hints (W2's store fetches the delta) and the send chips' `wa_status` (W1's
   * WaSendService). No consumer until those land: an event nobody listens to is dropped, the stream goes on.
   */
  readonly chat$ = new Subject<ChatStreamEvent>();
  readonly waStatus$ = new Subject<WaStatusEvent>();

  private running = false;
  private mode: 'stream' | 'polling' = 'stream';
  private failures = 0;
  /** bumped on every connect / abort: callbacks of an older stream see a different number and do nothing */
  private gen = 0;
  private ctrl: AbortController | null = null;
  private gotHello = false;
  private byeSeen = false;
  private forceRefresh = false;
  /** one refresh at a time (the stream, a poll and the badges may all need one) */
  private refreshing: Promise<void> | null = null;
  /** the stream or a poll reported the user's position; until then a poll is a silent catch-up (no toasts) */
  private synced = false;
  private hellos = 0;
  /** the newest notification id this tab has seen: sent as Last-Event-ID, used as poll `after` */
  private lastId = 0;
  private readonly seen = new Set<number>();
  private readonly timers = new Map<TimerKey, ReturnType<typeof setTimeout>>();
  /** one badges request at a time; a hint meanwhile asks for one more after it */
  private badgesInflight = false;
  private badgesAgain = false;

  constructor(private readonly deps: NotifEngineDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /* ------------------------------------------------------------------ lifecycle */

  start(): void {
    if (this.running) return;
    this.running = true;
    this.mode = 'stream';
    this.failures = 0;
    this.synced = false;
    this.hellos = 0;
    void this.loadBadges();
    void this.connect();
  }

  /** Stop connecting (stream, polls, timers) but keep the data; `start()` resumes. */
  private halt(): void {
    this.running = false;
    this.abortStream();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.badgesInflight = false;
    this.badgesAgain = false;
    this.connection.set('off');
  }

  /** Sign-out / platform host: abort everything and forget the user's data. */
  stop(): void {
    const was = this.running || this.lastId > 0 || this.seen.size > 0;
    this.halt();
    if (!was) return;
    this.mode = 'stream';
    this.failures = 0;
    this.lastId = 0;
    this.seen.clear();
    this.unread.set(0);
    this.recent.set([]);
    this.recentLoaded.set(false);
    this.badges.set({});
  }

  /** The browser is back online: reconnect now unless the stream is up. */
  online(): void {
    if (!this.running || this.connection() === 'live' || this.connection() === 'connecting') return;
    void this.connect();
  }

  /* ------------------------------------------------------------------ stream */

  private async connect(): Promise<void> {
    if (!this.running) return;
    this.abortStream();
    const gen = this.gen;
    this.clear('retry');
    this.clear('streamRetry');
    if (this.mode !== 'polling') this.connection.set(this.failures ? 'retrying' : 'connecting');
    try {
      await this.freshToken();
    } catch (e) {
      if (gen === this.gen) this.onError(e, () => this.streamFailed(gen, 'network'));
      return;
    }
    if (gen !== this.gen || !this.running) return;

    const ctrl = new AbortController();
    this.ctrl = ctrl;
    this.gotHello = false;
    this.byeSeen = false;
    this.set('hello', () => this.noHello(gen), NOTIF_TIMING.helloMs);
    this.kick(gen);
    const headers: Record<string, string> = { Accept: 'text/event-stream', Authorization: `Bearer ${this.deps.token() ?? ''}` };
    if (this.lastId > 0) headers['Last-Event-ID'] = String(this.lastId);

    let res: Response;
    try {
      res = await this.deps.fetch(API.notifications.stream, { headers, signal: ctrl.signal, cache: 'no-store', credentials: 'same-origin' });
    } catch {
      if (gen === this.gen) this.streamFailed(gen, 'network');
      return;
    }
    if (gen !== this.gen) return;
    if (res.status === 503 || res.status === 423) {
      // 503 stream_busy (too many streams for the center / the process): its details say when to come back
      const body = (await res.json().catch(() => null)) as { details?: { retryMs?: unknown } } | null;
      if (gen === this.gen) this.streamFailed(gen, 'busy', Number(body?.details?.retryMs) || NOTIF_TIMING.busyMs);
      return;
    }
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => undefined);
      if (res.status === 401) this.forceRefresh = true;
      this.streamFailed(gen, 'http');
      return;
    }

    const parser = new SseParser({ message: (m) => this.onMessage(m, gen) });
    try {
      await readSse(res.body.pipeThrough(new TextDecoderStream()), parser, () => this.kick(gen));
    } catch {
      if (gen === this.gen) this.streamFailed(gen, 'network');
      return;
    }
    // the server closed the stream: after a `bye` its own plan runs, otherwise reconnect with backoff
    if (gen === this.gen && !this.byeSeen) this.streamFailed(gen, 'closed');
  }

  private abortStream(): void {
    this.gen++;
    this.clear('watchdog');
    this.clear('hello');
    const c = this.ctrl;
    this.ctrl = null;
    c?.abort();
  }

  /** bytes arrived: re-arm the no-bytes watchdog */
  private kick(gen: number): void {
    this.set('watchdog', () => {
      if (gen === this.gen) this.streamFailed(gen, 'stalled');
    }, NOTIF_TIMING.watchdogMs);
  }

  private noHello(gen: number): void {
    if (gen !== this.gen || this.gotHello) return;
    this.abortStream();
    this.failures++;
    this.enterPolling(NOTIF_TIMING.streamRetryMs);
  }

  private streamFailed(gen: number, why: 'network' | 'http' | 'busy' | 'closed' | 'stalled', retryMs: number = NOTIF_TIMING.busyMs): void {
    if (gen !== this.gen || !this.running) return;
    this.abortStream();
    this.failures++;
    // the server is full: poll meanwhile, try the stream again when it said
    if (why === 'busy') return this.enterPolling(this.jittered(retryMs));
    if (this.mode === 'polling') {
      this.connection.set('polling');
      this.set('streamRetry', () => void this.connect(), NOTIF_TIMING.streamRetryMs);
      return;
    }
    if (this.failures >= NOTIF_TIMING.maxFailures) return this.enterPolling(NOTIF_TIMING.streamRetryMs);
    const steps = NOTIF_TIMING.backoffMs;
    const base = steps[Math.min(this.failures - 1, steps.length - 1)]!;
    this.connection.set('retrying');
    this.set('retry', () => void this.connect(), this.jittered(base));
  }

  private jittered(ms: number): number {
    const r = this.deps.random?.() ?? Math.random();
    return Math.round(ms * (1 + NOTIF_TIMING.jitter * (2 * r - 1)));
  }

  private onMessage(m: SseMessage, gen: number): void {
    if (gen !== this.gen) return;
    let data: unknown;
    try {
      data = m.data ? JSON.parse(m.data) : {};
    } catch {
      return; // not ours to understand: ignore the event, keep the stream
    }
    switch (m.event as keyof NotifStreamPayloads) {
      case 'hello':
        return this.onHello(data as NotifStreamPayloads['hello']);
      case 'notification':
        return this.onNotification(data as NotifStreamPayloads['notification'], m.id);
      case 'read':
        return this.applyRead(data as NotifReadChange, true);
      case 'badges':
        return this.badgesSoon();
      case 'reauth':
        this.forceRefresh = true;
        void this.connect();
        return;
      case 'bye':
        return this.onBye(data as NotifStreamPayloads['bye']);
      case 'chat': {
        const e = data as Partial<ChatStreamEvent> | null;
        if (e && typeof e.c === 'number' && typeof e.k === 'string') this.chat$.next({ c: e.c, k: e.k });
        return;
      }
      case 'wa_status': {
        const e = data as Partial<WaStatusEvent> | null;
        if (e && typeof e.messageId === 'number' && typeof e.status === 'string') this.waStatus$.next({ messageId: e.messageId, logId: e.logId ?? null, status: e.status });
        return;
      }
      default:
    }
  }

  private onHello(h: NotifStreamPayloads['hello']): void {
    this.gotHello = true;
    this.clear('hello');
    this.failures = 0;
    this.mode = 'stream';
    this.clear('poll');
    this.clear('streamRetry');
    this.connection.set('live');
    if (typeof h.unread === 'number') this.unread.set(h.unread);
    if (typeof h.lastId === 'number') this.lastId = Math.max(this.lastId, h.lastId);
    this.synced = true;
    // after a reconnect the counts may have moved while we were away
    if (this.hellos++ > 0) this.badgesSoon();
  }

  private onNotification(p: NotifStreamPayloads['notification'], eventId: string): void {
    const item = p?.item;
    if (!item || typeof item.id !== 'number') return;
    const id = Number(eventId) || item.id;
    this.lastId = Math.max(this.lastId, id, item.id);
    if (!this.add(item)) return;
    if (!p.replay && !item.readAt) {
      this.unread.update((n) => n + 1);
      this.deps.onLive(item);
      // a new website request «طلبات الالتحاق»: its menu badge (inquiriesNew) counts it now, not at the next poll
      if (item.kind === 'inquiry.new') this.badgesSoon();
    }
  }

  private onBye(b: NotifStreamPayloads['bye']): void {
    this.byeSeen = true;
    // signed out (sessions revoked, user deactivated): the app expires the session; the effect starts us again on sign-in
    if (b?.reason === 'signed_out') return this.onError(new SessionOverError(), () => undefined);
    // the center was suspended: no stream until the next start; what the user saw stays
    if (b?.reason === 'suspended') return this.halt();
    let wait = Math.max(0, Number(b?.retryMs) || 0) + Math.round((this.deps.random?.() ?? Math.random()) * 1000);
    if (b?.reason === 'limit') wait = Math.max(wait, NOTIF_TIMING.limitMinMs);
    this.abortStream();
    if (wait >= NOTIF_TIMING.pollMs) return this.enterPolling(wait);
    this.connection.set('retrying');
    this.set('retry', () => void this.connect(), wait);
  }

  /* ------------------------------------------------------------------ polling fallback */

  private enterPolling(streamRetryMs: number): void {
    this.mode = 'polling';
    this.connection.set('polling');
    this.clear('retry');
    if (!this.timers.has('poll')) void this.poll();
    this.set('streamRetry', () => void this.connect(), streamRetryMs);
  }

  private async poll(): Promise<void> {
    this.clear('poll');
    if (!this.running || this.mode !== 'polling') return;
    try {
      await this.freshToken();
      const r = await this.deps.getJson<NotificationPoll>(`${API.notifications.poll}?after=${this.lastId}`);
      if (!this.running || this.mode !== 'polling') return;
      const silent = !this.synced;
      for (const item of [...(r.items ?? [])].sort((a, b) => a.id - b.id)) {
        this.lastId = Math.max(this.lastId, item.id);
        if (this.add(item) && !silent && !item.readAt) this.deps.onLive(item);
      }
      if (typeof r.unread === 'number') this.unread.set(r.unread);
      if (typeof r.lastId === 'number') this.lastId = Math.max(this.lastId, r.lastId);
      this.synced = true;
    } catch (e) {
      this.onError(e, () => undefined);
    } finally {
      if (this.running && this.mode === 'polling') this.set('poll', () => void this.poll(), NOTIF_TIMING.pollMs);
    }
  }

  /* ------------------------------------------------------------------ data */

  /** Add an item once (by id); returns true when it was new. */
  private add(item: NotificationItem): boolean {
    if (this.seen.has(item.id)) return false;
    this.seen.add(item.id);
    this.recent.update((list) => [item, ...list].sort(byIdDesc).slice(0, NOTIF_TIMING.recentMax));
    this.arrivals$.next(item);
    return true;
  }

  /** The latest page from the server (the bell panel opens with it); also the authoritative unread total. */
  async loadRecent(limit: number = NOTIF_TIMING.recentPage): Promise<void> {
    if (!this.running) return;
    try {
      await this.freshToken();
      const page = await this.deps.getJson<NotificationPage>(`${API.notifications.list}?limit=${limit}`);
      if (!this.running) return;
      const fresh = new Map(page.items.map((i) => [i.id, i]));
      for (const i of page.items) this.seen.add(i.id);
      this.recent.update((list) => [...page.items, ...list.filter((i) => !fresh.has(i.id))].sort(byIdDesc).slice(0, NOTIF_TIMING.recentMax));
      if (typeof page.unread === 'number') this.unread.set(page.unread);
      this.recentLoaded.set(true);
    } catch (e) {
      this.onError(e, () => undefined);
      throw e;
    }
  }

  /** One page of the user's notifications (the /notifications page), newest first. */
  async list(q: NotifListQuery = {}): Promise<NotificationPage> {
    const params = new URLSearchParams({ limit: String(q.limit ?? NOTIF_LIMITS.pageSize) });
    if (q.before) params.set('before', String(q.before));
    if (q.unread) params.set('unread', '1');
    if (q.category) params.set('category', q.category);
    await this.freshToken();
    const page = await this.deps.getJson<NotificationPage>(`${API.notifications.list}?${params}`);
    if (typeof page.unread === 'number' && this.running) this.unread.set(page.unread);
    return page;
  }

  async loadBadges(): Promise<void> {
    if (!this.running) return;
    if (this.badgesInflight) {
      this.badgesAgain = true;
      return;
    }
    this.badgesInflight = true;
    try {
      await this.freshToken();
      const b = await this.deps.getJson<NavBadges>(API.notifications.badges);
      if (this.running) this.badges.set(b ?? {});
    } catch (e) {
      this.onError(e, () => undefined);
    } finally {
      this.badgesInflight = false;
      if (this.badgesAgain) {
        this.badgesAgain = false;
        void this.loadBadges();
      }
    }
  }

  /** A `badges` hint: refetch once, after the debounce plus a random 0–5 s (spreads a center's tabs). */
  private badgesSoon(): void {
    const jitter = Math.round((this.deps.random?.() ?? Math.random()) * NOTIF_TIMING.badgesJitterMs);
    this.set('badges', () => void this.loadBadges(), NOTIF_TIMING.badgesDebounceMs + jitter);
  }

  private syncSoon(): void {
    this.set('sync', () => void this.loadRecent().catch(() => undefined), NOTIF_TIMING.syncDebounceMs);
  }

  /** Mark one read (optimistic); the server's answer is the unread total. */
  async markRead(item: Pick<NotificationItem, 'id' | 'readAt'>): Promise<void> {
    if (item.readAt) return;
    this.applyRead({ ids: [item.id] }, false);
    if (!this.recent().some((i) => i.id === item.id)) this.unread.update((n) => Math.max(0, n - 1));
    await this.freshToken();
    const r = await this.deps.postJson<NotificationReadResponse>(API.notifications.read(item.id), {});
    if (typeof r?.unread === 'number') this.unread.set(r.unread);
  }

  async markAllRead(category?: NotifCategory): Promise<void> {
    this.applyRead(category ? { all: true, category } : { all: true }, false);
    await this.freshToken();
    const r = await this.deps.postJson<NotificationReadResponse>(API.notifications.readAll, category ? { category } : {});
    if (typeof r?.unread === 'number') this.unread.set(r.unread);
  }

  async remove(item: Pick<NotificationItem, 'id' | 'readAt'>): Promise<void> {
    await this.freshToken();
    await this.deps.delete(API.notifications.remove(item.id));
    const known = this.recent().find((i) => i.id === item.id);
    this.recent.update((list) => list.filter((i) => i.id !== item.id));
    if (!(known ?? item).readAt) this.unread.update((n) => Math.max(0, n - 1));
    this.removed$.next(item.id);
  }

  /**
   * Apply a read change to `recent` and the unread total. From the stream (another tab), ids this tab does not hold
   * and category changes cannot be counted locally: the latest page is fetched again for the true total.
   */
  private applyRead(change: NotifReadChange, fromServer: boolean): void {
    const ids = new Set(change.ids ?? []);
    const hits = (i: NotificationItem) => (change.all ? !change.category || i.category === change.category : ids.has(i.id));
    const readAt = new Date(this.now()).toISOString();
    let changed = 0;
    this.recent.update((list) =>
      list.map((i) => {
        if (i.readAt || !hits(i)) return i;
        changed++;
        return { ...i, readAt };
      }),
    );
    if (change.all && !change.category) this.unread.set(0);
    else if (change.all) {
      if (fromServer) this.syncSoon();
      else this.unread.update((n) => Math.max(0, n - changed));
    } else {
      this.unread.update((n) => Math.max(0, n - changed));
      if (fromServer && [...ids].some((id) => !this.recent().some((i) => i.id === id))) this.syncSoon();
    }
    this.reads$.next(change);
  }

  /* ------------------------------------------------------------------ helpers */

  /** Refresh the access token first when it is (nearly) expired, so no request of ours ever gets a 401. */
  private async freshToken(): Promise<void> {
    const token = this.deps.token();
    const exp = jwtExpMs(token);
    if (!this.forceRefresh && token && (exp === null || exp - this.now() > NOTIF_TIMING.refreshLeadMs)) return;
    this.forceRefresh = false;
    this.refreshing ??= this.deps.refresh().finally(() => (this.refreshing = null));
    await this.refreshing;
  }

  private onError(e: unknown, otherwise: () => void): void {
    if (e instanceof SessionOverError) {
      // several requests may learn it at once: report it once
      if (!this.running) return;
      this.stop();
      this.deps.onSessionOver();
      return;
    }
    otherwise();
  }

  private set(key: TimerKey, fn: () => void, ms: number): void {
    this.clear(key);
    this.timers.set(key, setTimeout(() => {
      this.timers.delete(key);
      fn();
    }, ms));
  }

  private clear(key: TimerKey): void {
    const t = this.timers.get(key);
    if (t !== undefined) clearTimeout(t);
    this.timers.delete(key);
  }
}

/**
 * Root store: runs the engine while a user is signed in on a center host (never on the platform console), stops it on
 * sign-out. Also the one place that turns a live notification into a toast (tab visible, panel closed) or a desktop
 * popup (tab hidden), and opens an item (mark read + its link).
 */
@Injectable({ providedIn: 'root' })
export class NotificationsStore {
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  private http = inject(HttpClient);
  private router = inject(Router);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  /** the toast / popup presenter, loaded on the first live notification (keeps it out of the initial bundle) */
  private presenter: Promise<{ present(item: NotificationItem, ctx: NotifPresentContext): unknown }> | null = null;

  private readonly engine = new NotifEngine({
    fetch: (url, init) => this.doc.defaultView!.fetch(url, init),
    token: () => this.auth.accessToken(),
    refresh: async () => {
      try {
        await firstValueFrom(this.auth.refreshOnce());
      } catch (e) {
        // 204 (no refresh cookie) / 401 (the session ended): over; anything else (offline) is retried later
        if (e instanceof NoSessionError || (e instanceof HttpErrorResponse && e.status === 401)) throw new SessionOverError();
        throw e;
      }
    },
    getJson: (url) => firstValueFrom(this.http.get<never>(url)),
    postJson: (url, body) => firstValueFrom(this.http.post<never>(url, body)),
    delete: async (url) => {
      await firstValueFrom(this.http.delete(url));
    },
    onLive: (item) => this.present(item),
    // a sign-out in this tab also ends its stream (bye signed_out): only a session still open is expired
    onSessionOver: () => {
      if (this.auth.isLoggedIn()) this.auth.expire();
    },
  });

  readonly unread = this.engine.unread.asReadonly();
  readonly recent = this.engine.recent.asReadonly();
  readonly recentLoaded = this.engine.recentLoaded.asReadonly();
  readonly badges = this.engine.badges.asReadonly();
  readonly connection = this.engine.connection.asReadonly();
  readonly arrivals$ = this.engine.arrivals$.asObservable();
  readonly reads$ = this.engine.reads$.asObservable();
  readonly removed$ = this.engine.removed$.asObservable();
  /** Phase 5: the inbox's `chat` hints (W2) and the send chips' `wa_status` (W1) */
  readonly chat$ = this.engine.chat$.asObservable();
  readonly waStatus$ = this.engine.waStatus$.asObservable();
  /** side-menu counts with the live unread total (the app's NAV_BADGES) */
  readonly navBadges = computed<NavBadges>(() => ({ ...this.engine.badges(), unread: this.engine.unread() }));
  /** the bell panel is open: live items show there, not as toasts */
  readonly panelOpen = signal(false);
  /** a minute clock for «منذ 5 دقائق» */
  readonly now = signal(Date.now());
  /** notifications run here: a signed-in user on a center host */
  readonly active = computed(() => this.auth.isLoggedIn() && this.ctx.kind() === 'tenant' && !!this.ctx.tenant());

  constructor() {
    effect(() => {
      const on = this.active();
      untracked(() => (on ? this.engine.start() : this.engine.stop()));
    });
    const win = this.doc.defaultView;
    const online = () => this.engine.online();
    win?.addEventListener('online', online);
    const tick = setInterval(() => {
      if (this.engine.isRunning) this.now.set(Date.now());
    }, 30_000);
    inject(DestroyRef).onDestroy(() => {
      win?.removeEventListener('online', online);
      clearInterval(tick);
      this.engine.stop();
    });
  }

  loadRecent(limit?: number): Promise<void> {
    return this.engine.loadRecent(limit);
  }
  list(q: NotifListQuery): Promise<NotificationPage> {
    return this.engine.list(q);
  }
  markRead(item: Pick<NotificationItem, 'id' | 'readAt'>): Promise<void> {
    return this.engine.markRead(item);
  }
  markAllRead(category?: NotifCategory): Promise<void> {
    return this.engine.markAllRead(category);
  }
  remove(item: Pick<NotificationItem, 'id' | 'readAt'>): Promise<void> {
    return this.engine.remove(item);
  }
  /** The menu's badges again, now (a screen that just changed a count, e.g. the inbox's read; the API's hint is debounced). */
  refreshBadges(): Promise<void> {
    return this.engine.loadBadges();
  }

  /** Open an item: mark it read (in the background) and go to its link. */
  open(item: NotificationItem): void {
    if (!item.readAt) void this.markRead(item).catch(() => undefined);
    if (item.link?.startsWith('/')) void this.router.navigateByUrl(item.link);
  }

  private present(item: NotificationItem): void {
    this.presenter ??= import('./notif-presenter').then((m) => this.injector.get(m.NotifPresenter));
    // a failed chunk load (a deploy meanwhile) is tried again with the next item
    void this.presenter.then((p) => p.present(item, { panelOpen: this.panelOpen(), open: (i) => this.open(i) })).catch(() => (this.presenter = null));
  }
}

/** What the presenter needs from the store for one live item. */
export interface NotifPresentContext {
  /** the bell panel shows the item already: no toast */
  panelOpen: boolean;
  /** a click on the toast / popup */
  open(item: NotificationItem): void;
}
