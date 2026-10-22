/**
 * The in-memory live hub: every open notification stream (SSE over fetch) of this API process, by center and user.
 * It never touches the database: producers hand it what they delivered (after the commit), REST hands it read
 * state, and the stream controller opens / ends streams.
 *
 * Limits (NOTIF_LIMITS): 4 streams per user (a 5th closes the user's oldest with `bye limit`), 200 per center and 1000
 * per process (beyond that the open is refused: 503 stream_busy). A stream whose unsent output passes 64 KB is
 * dropped (`bye slow`). One process-wide ticker (25 s) writes `: ping` and, for a stream whose access token expires
 * within 60 s, writes `reauth` and ends it (the client refreshes its token, then reconnects). Badge hints are
 * debounced per center (one `badges` event per 10 s at most).
 */
import { NOTIF_LIMITS, type NotifByeReason, type NotifStreamEventName, type NotifStreamPayloads, type NotificationItem } from '@ecms/shared';
import { als } from '../../core/tenancy/tenant-context.js';
import type { TenantRecord } from '../../db/types.js';
import type { Delivery } from './deliver.js';

/** Process-wide timers must not keep the request context they were created in alive (AsyncLocalStorage). */
const detached = <T>(fn: () => T): T => als.exit(fn);

/** The «ECMS Pro» app device's family of the current request (Phase 8: an `m:t:` token), else null. */
const appFamilyOfRequest = (): string | null => {
  const d = als.getStore()?.device;
  return d?.kind === 'staff' ? d.familyId : null;
};

/** What the hub writes to (an Express Response in production, a fake in unit tests). */
export interface StreamSink {
  write(chunk: string): boolean;
  end(): void;
  destroy?(): void;
  readonly writableLength: number;
  readonly writableFinished?: boolean;
}

export interface HubStream {
  readonly id: number;
  readonly tenantId: number;
  readonly userId: number;
  /** token_version of the access token that opened it (a change means the user signed in again / was reset) */
  readonly tokenVersion: number;
  /** expiry of that access token (ms since epoch) */
  readonly expiresAt: number;
  /**
   * Phase 8 (P8-A1): the refresh family of an «ECMS Pro» app token (its device's — ctx().device when the stream opened);
   * null for a web token. The re-check judges an app stream by its own family and device, not by «any session».
   */
  readonly familyId: string | null;
  readonly openedAt: number;
  readonly sink: StreamSink;
  /** which menu badges the user sees (badge hints go only to streams that care); undefined = every hint */
  readonly see?: StreamSee;
  closed: boolean;
  /** frames held back until the stream is ready (hello + replay written first) */
  held: { frame: string; item?: NotificationItem }[] | null;
  /** notifications with an id up to this were counted in `hello` (sent with replay: true, never counted twice) */
  replayUpTo: number;
}

/** What a stream's user sees in the menu badges (from their permissions when the stream opened). */
export interface StreamSee {
  /** canSeeBalances: «المستحقات» */
  money: boolean;
  /** attendance:mark: «تسجيل الحضور» */
  attendance: boolean;
  /** a teacher-limited user's teacher id (only their own sessions count); null = not limited */
  teacherId: number | null;
  /** Phase 5: canReadChat — the inbox's `chat` events and the «المحادثات» badge (never a teacher-limited user) */
  chat?: boolean;
  /** Phase 5: may send WhatsApp messages (reminder:send or result:send) — the `wa_status` events of the send chips */
  waStatus?: boolean;
}

/** The stream events that are not notifications: sent with broadcast() / toUser() (Phase 5). */
export type LiveEventName = 'chat' | 'wa_status';

/**
 * Which badge counts may have changed: `money` (what students owe), `attendance` = sessions of these teachers
 * (group's or session's teacher; true = any session).
 */
export interface BadgeHint {
  money?: boolean;
  attendance?: true | readonly (number | null)[];
  /** Phase 5: the inbox's unread count («المحادثات») */
  chat?: boolean;
}

export function mergeBadgeHints(a: BadgeHint | null, b: BadgeHint): BadgeHint {
  if (!a) return { ...b };
  const att = a.attendance === true || b.attendance === true ? true
    : a.attendance || b.attendance ? [...new Set([...(a.attendance || []), ...(b.attendance || [])])] : undefined;
  return { ...(a.money || b.money ? { money: true } : {}), ...(att ? { attendance: att } : {}), ...(a.chat || b.chat ? { chat: true } : {}) };
}

/** Does a stream's user see a badge this hint is about? */
export function wantsHint(see: StreamSee | undefined, hint: BadgeHint): boolean {
  if (!see) return true;
  if (hint.money && see.money) return true;
  if (hint.chat && see.chat) return true;
  if (!hint.attendance || !see.attendance) return false;
  return see.teacherId === null || hint.attendance === true || hint.attendance.includes(see.teacherId);
}

export interface HubOptions {
  perUser: number;
  perTenant: number;
  perProcess: number;
  heartbeatMs: number;
  /** a stream with more unsent bytes than this is dropped (bye slow) */
  maxBufferBytes: number;
  /** a token expiring within this window gets `reauth` and its stream ends */
  reauthWithinMs: number;
  badgesDebounceMs: number;
  /** after `bye shutdown` + end, a stream still not flushed by then has its socket destroyed */
  shutdownGraceMs: number;
  now: () => number;
  random: () => number;
}

export const HUB_DEFAULTS: HubOptions = {
  perUser: NOTIF_LIMITS.streamsPerUser,
  perTenant: NOTIF_LIMITS.streamsPerTenant,
  perProcess: NOTIF_LIMITS.streamsPerProcess,
  heartbeatMs: NOTIF_LIMITS.heartbeatMs,
  maxBufferBytes: 64 * 1024,
  reauthWithinMs: 60_000,
  badgesDebounceMs: 10_000,
  shutdownGraceMs: 200,
  now: () => Date.now(),
  random: () => Math.random(),
};

/** How long a client waits before reconnecting, per reason (0 = never: it must sign in / the center is off). */
export function retryMsFor(reason: NotifByeReason, random: () => number = Math.random): number {
  switch (reason) {
    case 'shutdown':
      return 3_000 + Math.floor(random() * 12_000); // spread the reconnects of a deploy over 3–15 s
    case 'limit':
      return 300_000; // another tab of the same user took the slot: poll meanwhile, try again later
    case 'slow':
      return 5_000;
    default:
      return 0;
  }
}

/** One SSE frame: `id:` (notifications only), `event:`, one `data:` line of JSON, blank line. */
export function sseFrame<K extends NotifStreamEventName>(event: K, data: NotifStreamPayloads[K], id?: number): string {
  return `${id != null ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export const PING_FRAME = ': ping\n\n';

export type OpenResult = { ok: true; stream: HubStream; evicted: HubStream | null } | { ok: false; reason: 'tenant' | 'process' | 'closing' };

interface TenantStreams {
  tenant: TenantRecord | null;
  users: Map<number, HubStream[]>;
  count: number;
}

export class NotificationHub {
  private readonly o: HubOptions;
  private readonly tenants = new Map<number, TenantStreams>();
  private total = 0;
  private seq = 0;
  private ticker: NodeJS.Timeout | null = null;
  private readonly badgeTimers = new Map<number, NodeJS.Timeout>();
  /** hints collected per center during the debounce window */
  private readonly badgeHints = new Map<number, BadgeHint>();
  private readonly badgeListeners = new Set<(tenantId: number) => void>();
  /** false between closeAll() (shutdown) and resume(): new streams are refused */
  private accepting = true;

  constructor(options: Partial<HubOptions> = {}) {
    this.o = { ...HUB_DEFAULTS, ...options };
  }

  /** Open streams in this process. */
  get size(): number {
    return this.total;
  }

  tenantSize(tenantId: number): number {
    return this.tenants.get(tenantId)?.count ?? 0;
  }

  /** Open streams of a user (oldest first) — or of the whole center when userId is omitted. */
  streams(tenantId: number, userId?: number): HubStream[] {
    const t = this.tenants.get(tenantId);
    if (!t) return [];
    if (userId !== undefined) return [...(t.users.get(userId) ?? [])];
    return [...t.users.values()].flat();
  }

  /** Centers with at least one open stream (their record as of the latest open). */
  tenantsWithStreams(): TenantRecord[] {
    return [...this.tenants.values()].filter((t) => t.count > 0 && t.tenant).map((t) => t.tenant!);
  }

  /**
   * Register a new stream (not ready yet: frames are held until ready()). Past the per-user cap the user's oldest
   * stream is closed (bye limit); a full center or process refuses (the caller answers 503 stream_busy).
   */
  open(p: { tenant: TenantRecord; userId: number; tokenVersion: number; expiresAt: number; sink: StreamSink; see?: StreamSee; familyId?: string | null }): OpenResult {
    if (!this.accepting) return { ok: false, reason: 'closing' }; // shutting down: a new stream would hold the close
    const t = this.tenants.get(p.tenant.id);
    const mine = t?.users.get(p.userId) ?? [];
    let evicted: HubStream | null = null;
    if (mine.length >= this.o.perUser) {
      evicted = mine[0]!;
      this.close(evicted, 'limit'); // the slot is reused: center / process totals do not grow
    } else if ((t?.count ?? 0) >= this.o.perTenant) {
      return { ok: false, reason: 'tenant' };
    } else if (this.total >= this.o.perProcess) {
      return { ok: false, reason: 'process' };
    }
    const stream: HubStream = {
      id: ++this.seq, tenantId: p.tenant.id, userId: p.userId, tokenVersion: p.tokenVersion, expiresAt: p.expiresAt,
      // an app stream: its device's family (the opening request's ctx().device, set by JwtAuthGuard for an `m:t:` token)
      familyId: p.familyId !== undefined ? p.familyId : appFamilyOfRequest(),
      openedAt: this.o.now(), sink: p.sink, see: p.see, closed: false, held: [], replayUpTo: 0,
    };
    let entry = this.tenants.get(p.tenant.id);
    if (!entry) this.tenants.set(p.tenant.id, (entry = { tenant: p.tenant, users: new Map(), count: 0 }));
    entry.tenant = p.tenant;
    const list = entry.users.get(p.userId) ?? [];
    list.push(stream);
    entry.users.set(p.userId, list);
    entry.count++;
    this.total++;
    this.startTicker();
    return { ok: true, stream, evicted };
  }

  /**
   * The stream's opening frames (hello, replay) were written: send what was held meanwhile, minus the notifications
   * the replay already carried. Notifications up to `lastId` (hello's) were counted in hello's unread total: they go
   * out with `replay: true` (from now on too), so the client never counts them twice.
   */
  ready(stream: HubStream, replayed: ReadonlySet<number> = new Set(), lastId = 0): void {
    const held = stream.held ?? [];
    stream.held = null;
    stream.replayUpTo = lastId;
    for (const h of held) {
      if (!h.item) this.write(stream, h.frame);
      else if (!replayed.has(h.item.id)) this.write(stream, this.notificationFrame(stream, h.item));
    }
  }

  private notificationFrame(stream: HubStream, item: NotificationItem): string {
    return sseFrame('notification', item.id <= stream.replayUpTo ? { item, replay: true } : { item }, item.id);
  }

  /** Write one event to one stream (held while not ready; a slow client is dropped). */
  send<K extends NotifStreamEventName>(stream: HubStream, event: K, data: NotifStreamPayloads[K], id?: number): void {
    const frame = sseFrame(event, data, id);
    if (stream.held) {
      const item = event === 'notification' ? (data as NotifStreamPayloads['notification']).item : undefined;
      stream.held.push(item ? { frame, item } : { frame });
      if (stream.held.reduce((n, h) => n + h.frame.length, 0) > this.o.maxBufferBytes) this.close(stream, 'slow');
      return;
    }
    this.write(stream, event === 'notification' ? this.notificationFrame(stream, (data as NotifStreamPayloads['notification']).item) : frame);
  }

  /** Raw write with the backpressure rule. */
  private write(stream: HubStream, frame: string): void {
    if (stream.closed) return;
    if (stream.sink.writableLength + frame.length > this.o.maxBufferBytes) {
      this.close(stream, 'slow');
      return;
    }
    try {
      stream.sink.write(frame);
    } catch {
      this.drop(stream);
    }
  }

  /** New notifications (after the commit): each recipient's open streams get a `notification` event. */
  publish(tenantId: number, deliveries: readonly Delivery[]): void {
    const t = this.tenants.get(tenantId);
    if (!t || !deliveries.length) return;
    for (const d of deliveries) {
      for (const s of t.users.get(d.userId) ?? []) this.send(s, 'notification', { item: d.item }, d.item.id);
    }
  }

  /**
   * Phase 5: a live event that is not a notification (`chat` — C1, `wa_status` — M1 / M2) to every stream of the center
   * whose user may see it: by default `chat` goes to StreamSee.chat streams, `wa_status` to StreamSee.waStatus streams
   * (a stream opened without `see` gets neither); `to` overrides the filter (it also gets the stream's user). Never
   * stored, never replayed.
   */
  broadcast<K extends LiveEventName>(tenantId: number, event: K, data: NotifStreamPayloads[K], to?: (see: StreamSee, userId: number) => boolean): void {
    const allowed = to ?? ((see: StreamSee) => (event === 'chat' ? see.chat === true : see.waStatus === true));
    for (const s of this.streams(tenantId)) if (s.see && allowed(s.see, s.userId)) this.send(s, event, data);
  }

  /** Phase 5: a live event to one user's streams (e.g. the sender's `wa_status`); the same visibility rule as broadcast(). */
  toUser<K extends LiveEventName>(tenantId: number, userId: number, event: K, data: NotifStreamPayloads[K]): void {
    for (const s of this.streams(tenantId, userId)) {
      if (s.see && (event === 'chat' ? s.see.chat === true : s.see.waStatus === true)) this.send(s, event, data);
    }
  }

  /** Read state changed (another tab / device): `read` to every stream of the user. */
  read(tenantId: number, userId: number, payload: NotifStreamPayloads['read']): void {
    for (const s of this.streams(tenantId, userId)) this.send(s, 'read', payload);
  }

  /**
   * Menu badge counts may have changed: one `badges` event per center per debounce window, only to the streams whose
   * user sees a badge the collected hints are about. Without a hint: every stream (e.g. a role change).
   */
  badges(tenantId: number, hint: BadgeHint = { money: true, attendance: true }): void {
    this.badgeHints.set(tenantId, mergeBadgeHints(this.badgeHints.get(tenantId) ?? null, hint));
    if (this.badgeTimers.has(tenantId)) return;
    const timer = detached(() => setTimeout(() => {
      this.badgeTimers.delete(tenantId);
      const collected = this.badgeHints.get(tenantId) ?? hint;
      this.badgeHints.delete(tenantId);
      for (const l of this.badgeListeners) l(tenantId);
      for (const s of this.streams(tenantId)) if (wantsHint(s.see, collected)) this.send(s, 'badges', {});
    }, this.o.badgesDebounceMs));
    timer.unref();
    this.badgeTimers.set(tenantId, timer);
  }

  /** Called right before a center's `badges` hint goes out (e.g. drop cached counts). */
  onBadges(listener: (tenantId: number) => void): () => void {
    this.badgeListeners.add(listener);
    return () => this.badgeListeners.delete(listener);
  }

  /** `reauth` then end: the client refreshes its access token and reconnects. */
  reauth(stream: HubStream): void {
    this.send(stream, 'reauth', {});
    this.end(stream);
  }

  /** Close with `bye {reason, retryMs}`. */
  close(stream: HubStream, reason: NotifByeReason): void {
    if (stream.closed) return;
    const frame = sseFrame('bye', { reason, retryMs: retryMsFor(reason, this.o.random) });
    if (stream.held) stream.held = null; // never ready: only the bye goes out
    try {
      stream.sink.write(frame);
    } catch {
      // the socket is gone already
    }
    this.end(stream);
    // a client that stopped reading would keep the socket (and its buffer) forever; at shutdown it would hold the close
    if (reason === 'slow') this.destroyUnlessFlushed(stream, 5_000);
    else if (reason === 'shutdown') this.destroyUnlessFlushed(stream, this.o.shutdownGraceMs);
  }

  /**
   * Destroy the stream's socket after `ms` unless its response finished flushing by then. A finished response no
   * longer owns its socket (it may already carry another request on the same keep-alive connection): left alone.
   */
  private destroyUnlessFlushed(stream: HubStream, ms: number): void {
    if (!stream.sink.destroy || stream.sink.writableFinished) return;
    detached(() => setTimeout(() => {
      if (!stream.sink.writableFinished) stream.sink.destroy?.();
    }, ms)).unref();
  }

  /** The client went away (request 'close'): forget the stream, write nothing. */
  drop(stream: HubStream): void {
    if (stream.closed) return;
    stream.closed = true;
    this.unregister(stream);
  }

  closeUser(tenantId: number, userId: number, reason: NotifByeReason): number {
    const list = this.streams(tenantId, userId);
    for (const s of list) this.close(s, reason);
    return list.length;
  }

  /** Center suspended (or deleted): every stream of it ends, no reconnect. */
  closeTenant(tenantId: number, reason: NotifByeReason = 'suspended'): number {
    const list = this.streams(tenantId);
    for (const s of list) this.close(s, reason);
    const timer = this.badgeTimers.get(tenantId);
    if (timer) clearTimeout(timer);
    this.badgeTimers.delete(tenantId);
    this.badgeHints.delete(tenantId);
    return list.length;
  }

  /**
   * Shutdown (deploy / restart): `bye shutdown` with a jittered retry to every stream, then end (sockets not flushed
   * within shutdownGraceMs are destroyed); new streams are refused until resume(); timers stopped.
   */
  closeAll(reason: NotifByeReason = 'shutdown'): number {
    this.accepting = false;
    let n = 0;
    for (const id of [...this.tenants.keys()]) n += this.closeTenant(id, reason);
    for (const timer of this.badgeTimers.values()) clearTimeout(timer);
    this.badgeTimers.clear();
    this.badgeHints.clear();
    this.stopTicker();
    return n;
  }

  /** Accept streams again (module init; closeAll stops accepting). */
  resume(): void {
    this.accepting = true;
  }

  /** One heartbeat: `: ping` to every ready stream, `reauth` + end for tokens expiring within the window. */
  tick(now = this.o.now()): void {
    for (const t of [...this.tenants.values()]) {
      for (const list of [...t.users.values()]) {
        for (const s of [...list]) {
          if (s.closed) continue;
          if (s.expiresAt - now <= this.o.reauthWithinMs) this.reauth(s);
          else if (!s.held) this.write(s, PING_FRAME);
        }
      }
    }
  }

  private end(stream: HubStream): void {
    if (stream.closed) return;
    stream.closed = true;
    this.unregister(stream);
    try {
      stream.sink.end();
    } catch {
      // already ended
    }
  }

  private unregister(stream: HubStream): void {
    const t = this.tenants.get(stream.tenantId);
    const list = t?.users.get(stream.userId);
    const i = list?.indexOf(stream) ?? -1;
    if (!t || !list || i < 0) return;
    list.splice(i, 1);
    if (!list.length) t.users.delete(stream.userId);
    t.count--;
    this.total--;
    if (t.count === 0) this.tenants.delete(stream.tenantId);
    if (this.total === 0) this.stopTicker();
  }

  private startTicker(): void {
    if (this.ticker) return;
    this.ticker = detached(() => setInterval(() => this.tick(), this.o.heartbeatMs));
    this.ticker.unref();
  }

  private stopTicker(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }
}

let shared: NotificationHub | null = null;

/** The process-wide hub (producers, REST, the stream controller, platform suspend). */
export function notificationHub(): NotificationHub {
  shared ??= new NotificationHub();
  return shared;
}

/** Items a user may have missed are re-sent with `replay: true` (no toast / popup on the client). */
export const replayPayload = (item: NotificationItem): NotifStreamPayloads['notification'] => ({ item, replay: true });
