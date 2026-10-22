/**
 * Playback sessions in memory (L-V1; docs/PHASE9-LMS-PLAN.md §6.2, §12.2; D18): one entry per live session — who, which
 * video and attempt, the device, the last beat, the position, the key groups fetched (the window / rate / budget / rip
 * rules of §6.3), the reported bytes and play seconds (the egress estimate, §12.4; «عدد مرات المشاهدة») — with an index by
 * (center, student) for the takeover and by (center, staff user) for the one-preview rule. NO database write per beat or
 * key: the entries are MIRRORED to `lrn_play_sessions` at start, at end and every LEARNING_PLAYBACK.mirrorSec (60 s), one
 * statement per center; the same tick ends the sessions without a beat for beatTimeoutSec (75 s) or older than
 * sessionMaxSec (6 h) as `expired`, ends as `revoked` the live sessions that lost their access since they started
 * (security review #14a: PlayService.recheckAccess — the center unlisted from protected video, «التعلّم» switched off,
 * the lesson or its course unpublished, the student's access to the course gone), and adds each session's new egress /
 * play seconds to `learning_usage_daily`.
 * After an API restart a session comes back from its mirror on its next call while the mirror is ≤ 90 s old (`reload`);
 * an ended one comes back ENDED (its reason answers the player). Ended entries stay 15 minutes for that, then go.
 * The daily key budget (distinct groups per student per Cairo day, across sessions) lives here too, seeded from the
 * day's mirrored sessions after a restart.
 * Memory (Phase 9b security review #3): every session of a (center, media, attempt) shares ONE parsed manifest (an LRU
 * of LRN_MANIFEST_CACHE entries; a manifest of a ready attempt never changes); an ended session drops its manifest and
 * request buffers once its end is mirrored (what an ended entry still answers needs none of them); the map holds at most
 * MAX_SESSIONS entries — the oldest ended (and mirrored) ones go first, and a start finds no room only when every entry
 * is live (503 learn_play_busy); the play start is limited per student / staff member (startAllowed).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { cairoToday, LEARNING_PLAYBACK as P, type LrnPlayClient, type LrnPlayEndReason, type LrnRendition, type LrnVideoManifest } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../../modules/billing/monthly-billing.job.js';
import { onCenter } from './centers.js';
import { groupOf } from './playlists.js';
import { all, exec, first } from './sql-util.js';
import { mirroredViewSeconds } from './views.js';
import { addUsage } from './worker.service.js';

export interface PlaySession {
  sid: string;
  tenant: TenantRecord;
  /** null = a staff preview */
  studentId: number | null;
  staffUserId: number | null;
  identityId: number | null;
  /** the portal refresh family the session started on (the bearer, when sent, must be of it) */
  familyId: string | null;
  deviceId: number | null;
  lessonId: number | null;
  courseId: number | null;
  mediaId: number;
  attempt: number;
  manifest: LrnVideoManifest;
  keyGroups: number;
  durationSec: number;
  client: LrnPlayClient;
  levelsCap?: '480p';
  wmCode: string;
  startedAt: number;
  lastBeat: number;
  pos: number;
  playing: boolean;
  endedAt: number | null;
  endReason: LrnPlayEndReason | null;
  /** distinct key groups served */
  groups: Set<number>;
  /** groups served but no longer listed in `groups` (a released ended entry; a reloaded one: the count is mirrored, not the groups) */
  groupsGone: number;
  /** window / rate breaks (the velocity rule) */
  breaks: number[];
  /** request times per kind (the per-session throttles) */
  hits: { beat: number[]; key: number[]; playlist: number[] };
  /** the player's reported bytes, the highest bandwidth served (bits/s), the seconds actually playing */
  bytes: number;
  maxBandwidth: number;
  playSec: number;
  /** «عدد مرات المشاهدة» from the keys (views.ts): the seconds of the distinct groups served, less the resume credit */
  viewSec: number;
  /**
   * the lesson's view budget (max_views × duration) and what the student's OTHER sessions had used when this one began
   * (views.ts: Σ max(play_sec, view_sec)): used up when prior + max(playSec, viewSec) ≥ maxSec. null = no limit
   */
  viewLimit: { maxViews: number; maxSec: number; prior: number } | null;
  /**
   * the resume credit (views.ts): of the groups the student's previous session of the lesson was served, those at its
   * last position (its group and the next: the resume point and the look-ahead) — at most two
   */
  credit: ReadonlySet<number> | null;
  /** what the usage table / the mirror already hold of this session */
  accounted: { egress: number; play: number; view: number };
  /** event counters (tamper, devtools, …) and play_sec, as mirrored into lrn_play_sessions.flags */
  flags: Record<string, number>;
  /** the last mirror wrote everything */
  dirty: boolean;
}

/** The distinct key groups a session was served. */
export const groupCount = (s: Pick<PlaySession, 'groups'> & Partial<Pick<PlaySession, 'groupsGone'>>): number => s.groups.size + (s.groupsGone ?? 0);

/** The estimated egress of a session (§12.4): min(the player's bytes, groups × 60 s × the highest bitrate served). */
export const egressOf = (s: Pick<PlaySession, 'bytes' | 'groups' | 'maxBandwidth'> & Partial<Pick<PlaySession, 'groupsGone'>>): number =>
  Math.round(Math.min(s.bytes, (groupCount(s) * P.keyGroupSec * s.maxBandwidth) / 8));

/** What an ended entry keeps instead of its manifest (nothing reads it: an ended session serves no playlist or key). */
export const ENDED_MANIFEST: LrnVideoManifest = Object.freeze({ v: 1, segmentSec: 6, keyGroupSegments: 10, prefix: '', renditions: Object.freeze([]) as unknown as LrnVideoManifest['renditions'] }) as LrnVideoManifest;
/**
 * The key pace of a student (a staff preview: a member) for one video on one Cairo day, ACROSS sessions (security
 * review #6: start → keys → end → start no longer resets it): the plan's per-minute and elapsed rules and the rip
 * detector of §6.3 count the groups first served that day.
 */
export interface DayPace {
  /** when the day's first session of the video started (the elapsed rule's origin) */
  firstAt: number;
  /** group → its first serve today, in serve order */
  firstServed: Map<number, number>;
  /** the day's new groups within the last minute */
  newTimes: number[];
  /** rip_suspect recorded (once a day) */
  ripRecorded: boolean;
}

/** Parsed manifests kept for sharing (one per center, media and attempt). */
export const LRN_MANIFEST_CACHE = 256;
/** The session map's ceiling (entries, live and ended). */
export const MAX_SESSIONS = 10_000;

/** Keep the times within the last `ms` (in place) and say how many remain. */
export function within(times: number[], now: number, ms: number): number {
  let i = 0;
  while (i < times.length && now - times[i]! > ms) i++;
  if (i) times.splice(0, i);
  return times.length;
}

const ENDED_KEEP_MS = 15 * 60_000;
const WM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A 6-character watermark code (no 0 / O / 1 / I). */
export function newWmCode(rand: (n: number) => Buffer): string {
  const b = rand(P.watermark.codeLength);
  return [...b].map((x) => WM_ALPHABET[x % WM_ALPHABET.length]).join('');
}

@Injectable()
export class PlaySessions implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('LearningPlay');
  private readonly bySid = new Map<string, PlaySession>();
  /** `${tenantId}:${studentId}` → sids */
  private readonly byStudent = new Map<string, Set<string>>();
  /** `${tenantId}:${day}:${studentId}` → the day's distinct `${media}:${group}` (+ what earlier processes served) */
  private readonly budget = new Map<string, { seeded: number; set: Set<string> }>();
  /** `${tenantId}:${day}:${studentId}` → takeovers today, and whether the event was recorded */
  private readonly takeovers = new Map<string, { n: number; recorded: boolean }>();
  /** `${dbName}:${mediaId}:${attempt}:${prefix}` → the ready attempt's manifest, shared by its sessions */
  private readonly manifests = new LRUCache<string, LrnVideoManifest>({ max: LRN_MANIFEST_CACHE });
  /** `${tenantId}:s${studentId}` / `${tenantId}:u${userId}` → the play starts of the window */
  private readonly starts = new Map<string, number[]>();
  /** `${tenantId}:${day}:s${studentId}|u${userId}:${mediaId}` → the day's key pace (security review #6) */
  private readonly pace = new Map<string, DayPace>();
  /** `${tenantId}:${day}:${studentId}` → starts per video today, and whether the restart event was recorded */
  private readonly restarts = new Map<string, { perMedia: Map<number, number>; recorded: boolean }>();
  /** `${tenantId}:${studentId}:${lessonId}` → the resume credit the student's last ended session of the lesson leaves (views.ts) */
  private readonly lastGroups = new Map<string, { at: number; groups: ReadonlySet<number> }>();
  private maxSessions = MAX_SESSIONS;
  private timer: NodeJS.Timeout | null = null;
  private mirroring: Promise<void> | null = null;
  /** set by PlayService: the live sessions of a center that lost their access (security review #14a) */
  private accessCheck: ((t: TenantRecord, live: PlaySession[]) => Promise<PlaySession[]>) | null = null;

  onModuleInit(): void {
    if (!monthlyBillingJobEnabled()) return;
    this.timer = setInterval(() => void this.tick().catch((e: unknown) => this.log.warn(`play mirror: ${e instanceof Error ? e.message : String(e)}`)), P.mirrorSec * 1000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.tick(Date.now(), { recheck: false }).catch(() => undefined);
  }

  /** PlayService's access recheck, run by every tick on the live sessions (security review #14a). */
  setAccessCheck(f: (t: TenantRecord, live: PlaySession[]) => Promise<PlaySession[]>): void {
    this.accessCheck = f;
  }

  /* ---------------------------------------------------------------- the map */

  get(sid: string): PlaySession | undefined {
    return this.bySid.get(sid);
  }

  /** The student's sessions not ended (this process). */
  liveOf(tenantId: number, studentId: number): PlaySession[] {
    return [...(this.byStudent.get(`${tenantId}:${studentId}`) ?? [])].map((sid) => this.bySid.get(sid)!).filter((s) => s && s.endedAt === null);
  }

  /** A staff member's previews not ended. */
  staffLiveOf(tenantId: number, userId: number): PlaySession[] {
    return [...this.bySid.values()].filter((s) => s.tenant.id === tenantId && s.staffUserId === userId && s.endedAt === null);
  }

  /** Every session in memory (tests, the console). */
  all(): PlaySession[] {
    return [...this.bySid.values()];
  }

  size(): number {
    return this.bySid.size;
  }

  /* ---------------------------------------------------------------- memory (security review #3) */

  /**
   * One more play start of `who` (`s<studentId>` / `u<userId>`) at the center? false = over
   * LEARNING_PLAYBACK.throttles.startsPerWindow in startsWindowSec (the refused start is not counted).
   */
  startAllowed(tenantId: number, who: string, now = Date.now()): boolean {
    const k = `${tenantId}:${who}`;
    const times = this.starts.get(k) ?? [];
    if (within(times, now, P.throttles.startsWindowSec * 1000) >= P.throttles.startsPerWindow) return false;
    times.push(now);
    this.starts.set(k, times);
    return true;
  }

  /** The starts of `who` in the current window (the restart signal's count). */
  startsOf(tenantId: number, who: string, now = Date.now()): number {
    const times = this.starts.get(`${tenantId}:${who}`);
    return times ? within(times, now, P.throttles.startsWindowSec * 1000) : 0;
  }

  /** The ready attempt's manifest, parsed once and shared by every session of it (`load` reads it on a miss). */
  async manifestOf(dbName: string, mediaId: number, attempt: number, prefix: string, load: () => Promise<LrnVideoManifest | null>): Promise<LrnVideoManifest | null> {
    const k = `${dbName}:${mediaId}:${attempt}:${prefix}`;
    const hit = this.manifests.get(k);
    if (hit) return hit;
    const m = await load();
    if (m && m.prefix === prefix) this.manifests.set(k, m);
    return m;
  }

  /** The resume credit the student's last ended session of the lesson left (≤ 24 h ago), or null. */
  prevGroupsOf(tenantId: number, studentId: number, lessonId: number): ReadonlySet<number> | null {
    return this.lastGroups.get(`${tenantId}:${studentId}:${lessonId}`)?.groups ?? null;
  }

  /** An ended entry whose end is mirrored keeps only what its answers need (its reason, who, the counts). */
  private release(s: PlaySession): void {
    if (s.manifest === ENDED_MANIFEST) return;
    if (s.studentId !== null && s.lessonId !== null && s.groups.size) {
      // the groups at its last position (the resume point and the look-ahead) that it was served
      const e = groupOf(s.pos, s.manifest);
      this.lastGroups.set(`${s.tenant.id}:${s.studentId}:${s.lessonId}`, { at: s.endedAt ?? Date.now(), groups: new Set([e, e + 1].filter((g) => s.groups.has(g))) });
    }
    s.manifest = ENDED_MANIFEST;
    s.groupsGone += s.groups.size;
    s.groups = new Set();
    s.breaks = [];
    s.hits = { beat: [], key: [], playlist: [] };
  }

  /** Room for one more entry: the oldest ended (and mirrored) entries go first. false = every entry is live. */
  private makeRoom(): boolean {
    if (this.bySid.size < this.maxSessions) return true;
    const ended = [...this.bySid.values()].filter((s) => s.endedAt !== null && !s.dirty).sort((a, b) => a.endedAt! - b.endedAt!);
    for (const s of ended) {
      if (this.bySid.size < this.maxSessions) break;
      this.forget(s);
    }
    return this.bySid.size < this.maxSessions;
  }

  /** Is there room for a new session (after dropping the oldest ended entries)? */
  hasRoom(): boolean {
    return this.makeRoom();
  }

  private put(s: PlaySession): void {
    this.bySid.set(s.sid, s);
    if (s.studentId !== null) {
      const k = `${s.tenant.id}:${s.studentId}`;
      if (!this.byStudent.has(k)) this.byStudent.set(k, new Set());
      this.byStudent.get(k)!.add(s.sid);
    }
  }

  /** Tests only: the map's ceiling. */
  setMaxSessionsForTests(n: number): void {
    this.maxSessions = n;
  }

  /** Is the session live now (not ended, a beat within 75 s, within its 6 h)? */
  isLive(s: PlaySession, now = Date.now()): boolean {
    return s.endedAt === null && now - s.lastBeat <= P.beatTimeoutSec * 1000 && now - s.startedAt <= P.sessionMaxSec * 1000;
  }

  /** Add a new session and write its row (the start's transaction or connection). */
  async add(conn: TenantConn, s: PlaySession, ipHash: string | null, uaHash: string | null): Promise<void> {
    await exec(conn, sql`insert into lrn_play_sessions (id, student_id, identity_id, staff_user_id, lesson_id, media_id, device_id, client, started_at,
        last_beat_at, ip_hash, ua_hash, wm_code, max_bandwidth)
      values (${s.sid}::uuid, ${s.studentId}, ${s.identityId}, ${s.staffUserId}, ${s.lessonId}, ${s.mediaId}, ${s.deviceId}, ${s.client},
        ${new Date(s.startedAt).toISOString()}::timestamptz, ${new Date(s.lastBeat).toISOString()}::timestamptz, ${ipHash}, ${uaHash}, ${s.wmCode}, ${s.maxBandwidth || null})`);
    this.makeRoom();
    this.put(s);
  }

  /** End a session (memory now; its row on the given connection, else at once on the center's). */
  async end(s: PlaySession, reason: LrnPlayEndReason, conn?: TenantConn, now = Date.now()): Promise<void> {
    if (s.endedAt !== null) return;
    s.endedAt = now;
    s.endReason = reason;
    s.dirty = true;
    await this.mirrorCenter(s.tenant, [s], conn).catch((e: unknown) => this.log.warn(`play session not mirrored at its end: ${e instanceof Error ? e.message : String(e)}`));
  }

  private forget(s: PlaySession): void {
    this.bySid.delete(s.sid);
    if (s.studentId !== null) {
      const k = `${s.tenant.id}:${s.studentId}`;
      this.byStudent.get(k)?.delete(s.sid);
      if (!this.byStudent.get(k)?.size) this.byStudent.delete(k);
    }
  }

  /* ---------------------------------------------------------------- the mirror */

  /** One mirror pass: recheck the live sessions' access, expire, write the dirty sessions per center, account usage, drop old ended entries. */
  async tick(now = Date.now(), o: { recheck?: boolean } = {}): Promise<void> {
    if (this.mirroring) return this.mirroring;
    this.mirroring = (async () => {
      if (o.recheck !== false && this.accessCheck) await this.recheck(now);
      const byTenant = new Map<number, { t: TenantRecord; list: PlaySession[] }>();
      for (const s of this.bySid.values()) {
        if (s.endedAt === null && !this.isLive(s, now)) {
          s.endedAt = now;
          s.endReason = 'expired';
          s.dirty = true;
        }
        if (s.dirty) {
          const e = byTenant.get(s.tenant.id) ?? { t: s.tenant, list: [] };
          e.list.push(s);
          byTenant.set(s.tenant.id, e);
        } else if (s.endedAt !== null && now - s.endedAt > ENDED_KEEP_MS) {
          this.forget(s);
        }
      }
      for (const [k, times] of this.starts) if (!within(times, now, P.throttles.startsWindowSec * 1000)) this.starts.delete(k);
      for (const [k, v] of this.lastGroups) if (now - v.at > 24 * 3600_000) this.lastGroups.delete(k);
      for (const { t, list } of byTenant.values()) {
        await this.mirrorCenter(t, list).catch((e: unknown) => this.log.warn(`play sessions of ${t.slug} not mirrored: ${e instanceof Error ? e.message : String(e)}`));
      }
      const day = cairoToday(new Date(now));
      for (const k of this.budget.keys()) if (!k.includes(`:${day}:`)) this.budget.delete(k);
      for (const k of this.takeovers.keys()) if (!k.includes(`:${day}:`)) this.takeovers.delete(k);
      for (const k of this.pace.keys()) if (!k.includes(`:${day}:`)) this.pace.delete(k);
      for (const k of this.restarts.keys()) if (!k.includes(`:${day}:`)) this.restarts.delete(k);
    })().finally(() => {
      this.mirroring = null;
    });
    return this.mirroring;
  }

  /** End as `revoked` the live sessions that lost their access (a center's check failing ends none of its sessions). */
  private async recheck(now: number): Promise<void> {
    const byTenant = new Map<number, { t: TenantRecord; list: PlaySession[] }>();
    for (const s of this.bySid.values()) {
      if (!this.isLive(s, now)) continue;
      const e = byTenant.get(s.tenant.id) ?? { t: s.tenant, list: [] };
      e.list.push(s);
      byTenant.set(s.tenant.id, e);
    }
    for (const { t, list } of byTenant.values()) {
      let gone: PlaySession[];
      try {
        gone = await this.accessCheck!(t, list);
      } catch (e) {
        this.log.warn(`play access recheck of ${t.slug} skipped: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      for (const s of gone) {
        if (s.endedAt !== null) continue;
        s.endedAt = now;
        s.endReason = 'revoked';
        s.flags['access'] = 1;
        s.dirty = true;
      }
    }
  }

  /** Write sessions of one center (one statement) and add their usage deltas. */
  private async mirrorCenter(t: TenantRecord, list: PlaySession[], conn?: TenantConn): Promise<void> {
    if (!list.length) return;
    const write = async (db: TenantConn) => {
      const values = list.map((s) => sql`(${s.sid}::uuid, ${new Date(s.lastBeat).toISOString()}::timestamptz,
        ${s.endedAt === null ? null : new Date(s.endedAt).toISOString()}::timestamptz, ${s.endReason}::text, ${groupCount(s)}::int,
        ${JSON.stringify({ ...s.flags, play_sec: Math.round(s.playSec), view_sec: Math.round(s.viewSec) })}::jsonb, ${Math.round(s.bytes)}::bigint, ${s.maxBandwidth || null}::int, ${s.deviceId}::int)`);
      await exec(db, sql`update lrn_play_sessions p set last_beat_at = v.last_beat, ended_at = coalesce(p.ended_at, v.ended_at),
          end_reason = coalesce(p.end_reason, v.end_reason), key_groups_fetched = greatest(p.key_groups_fetched, v.groups), flags = v.flags,
          bytes = greatest(p.bytes, v.bytes), max_bandwidth = coalesce(v.max_bandwidth, p.max_bandwidth)
        from (values ${sql.join(values, sql`, `)}) as v(id, last_beat, ended_at, end_reason, groups, flags, bytes, max_bandwidth, device_id)
        where p.id = v.id`);
      // the device's last use (one row per device)
      const devices = [...new Set(list.map((s) => s.deviceId).filter((d): d is number => d !== null))];
      if (devices.length) await exec(db, sql`update lrn_devices set last_seen = now() where id in (${sql.join(devices.map((d) => sql`${d}`), sql`, `)}) and released_at is null`);
    };
    if (conn) await write(conn);
    else await onCenter(t, write);
    for (const s of list) s.dirty = false;
    // ended and mirrored: the manifest and the buffers go (the usage below needs only the counts)
    for (const s of list) if (s.endedAt !== null) this.release(s);
    // usage: the egress estimate and play seconds since the last mirror (students' sessions and staff previews alike)
    let egress = 0;
    let play = 0;
    for (const s of list) {
      const e = egressOf(s);
      egress += Math.max(0, e - s.accounted.egress);
      play += Math.max(0, Math.round(s.playSec) - s.accounted.play);
      s.accounted = { egress: Math.max(e, s.accounted.egress), play: Math.max(Math.round(s.playSec), s.accounted.play), view: Math.max(Math.round(s.viewSec), s.accounted.view) };
    }
    if (egress || play) await addUsage(platformDb(), t.id, { egressBytes: egress, playSeconds: play }).catch(() => undefined);
  }

  /* ---------------------------------------------------------------- after a restart */

  /**
   * A session this process does not hold: its mirror (the request's center). Live and mirrored within 90 s → back in the
   * map; ended (or too old) → an ENDED entry, so the caller answers its reason. null = no such session here.
   */
  async reload(conn: TenantConn, tenant: TenantRecord, sid: string, now = Date.now()): Promise<PlaySession | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(sid)) return null;
    const row = await first<{
      studentId: number | null; identityId: number | null; staffUserId: number | null; lessonId: number | null; mediaId: number | null; deviceId: number | null;
      client: LrnPlayClient; startedAt: string; lastBeatAt: string | null; endedAt: string | null; endReason: LrnPlayEndReason | null; wmCode: string | null;
      groups: number; flags: Record<string, number>; bytes: number; maxBandwidth: number | null;
      ready: boolean | null; prefix: string | null; attempt: number | null; keyGroups: number | null; durationMs: number | null; courseId: number | null; maxViews: number | null;
    }>(conn, sql`select p.student_id as "studentId", p.identity_id as "identityId", p.staff_user_id as "staffUserId", p.lesson_id as "lessonId",
        p.media_id as "mediaId", p.device_id as "deviceId", p.client, p.started_at as "startedAt", p.last_beat_at as "lastBeatAt", p.ended_at as "endedAt",
        p.end_reason as "endReason", p.wm_code as "wmCode", p.key_groups_fetched as groups, p.flags, p.bytes::float8 as bytes, p.max_bandwidth as "maxBandwidth",
        m.status = 'ready' and m.manifest is not null and m.manifest->>'prefix' = m.cdn_prefix as "ready", m.cdn_prefix as "prefix",
        m.attempt, m.key_groups as "keyGroups", m.duration_ms as "durationMs", l.course_id as "courseId", l.max_views as "maxViews"
      from lrn_play_sessions p left join lrn_media m on m.id = p.media_id left join lrn_lessons l on l.id = p.lesson_id
      where p.id = ${sid}::uuid`);
    if (!row || !row.mediaId) return null;
    const started = new Date(row.startedAt).getTime();
    const beat = row.lastBeatAt ? new Date(row.lastBeatAt).getTime() : started;
    let live = !row.endedAt && now - beat <= P.reloadMirrorMaxAgeSec * 1000 && now - started <= P.sessionMaxSec * 1000 && row.ready === true;
    // an ended session needs no manifest; a live one shares its attempt's
    const manifest = live ? await this.manifestOf(tenant.dbName, row.mediaId, Number(row.attempt ?? 0), row.prefix ?? '', async () =>
      (await first<{ m: LrnVideoManifest | null }>(conn, sql`select manifest as m from lrn_media where id = ${row.mediaId}`))?.m ?? null) : null;
    if (!manifest) live = false;
    const s: PlaySession = {
      sid, tenant, studentId: row.studentId, staffUserId: row.staffUserId, identityId: row.identityId, familyId: null, deviceId: row.deviceId,
      lessonId: row.lessonId, courseId: row.courseId, mediaId: row.mediaId, attempt: Number(row.attempt ?? 0),
      manifest: manifest ?? ENDED_MANIFEST, keyGroups: Number(row.keyGroups ?? 0),
      durationSec: Math.round(Number(row.durationMs ?? 0) / 1000), client: row.client, wmCode: row.wmCode ?? '',
      startedAt: started, lastBeat: beat, pos: 0, playing: false,
      endedAt: live ? null : (row.endedAt ? new Date(row.endedAt).getTime() : now), endReason: live ? null : (row.endReason ?? 'expired'),
      groups: new Set(), groupsGone: Number(row.groups ?? 0), breaks: [], hits: { beat: [], key: [], playlist: [] },
      bytes: Number(row.bytes ?? 0), maxBandwidth: Number(row.maxBandwidth ?? 0), playSec: Number(row.flags?.['play_sec'] ?? 0),
      viewSec: Number(row.flags?.['view_sec'] ?? 0), viewLimit: null, credit: null,
      accounted: { egress: 0, play: Number(row.flags?.['play_sec'] ?? 0), view: Number(row.flags?.['view_sec'] ?? 0) }, flags: { ...(row.flags ?? {}) },
      dirty: !live && !row.endedAt,
      // the family is not mirrored: a reloaded session takes the bearer's identity check only
    };
    s.accounted.egress = egressOf(s);
    // the view budget again (security review #4): what the student's other sessions of the lesson used
    if (live && row.maxViews && s.studentId !== null && s.lessonId !== null && s.durationSec > 0) {
      s.viewLimit = { maxViews: row.maxViews, maxSec: row.maxViews * s.durationSec, prior: await mirroredViewSeconds(conn, s.studentId, s.lessonId, sid) };
    }
    this.makeRoom();
    this.put(s);
    return s;
  }

  /* ---------------------------------------------------------------- the daily budget and the takeovers */

  /** The student's distinct groups today (seeded once from the day's mirrored sessions). */
  async budgetOf(conn: TenantConn, tenantId: number, studentId: number, now = new Date()): Promise<{ seeded: number; set: Set<string> }> {
    const k = `${tenantId}:${cairoToday(now)}:${studentId}`;
    let b = this.budget.get(k);
    if (!b) {
      const day = cairoToday(now);
      const mine = new Set([...this.bySid.values()].filter((s) => s.tenant.id === tenantId && s.studentId === studentId).map((s) => s.sid));
      const r = await all<{ id: string; n: number }>(conn, sql`select id::text as id, key_groups_fetched as n from lrn_play_sessions
        where student_id = ${studentId} and started_at >= (${day}::date::timestamp at time zone 'Africa/Cairo')`);
      b = { seeded: r.filter((x) => !mine.has(x.id)).reduce((t, x) => t + Number(x.n), 0), set: new Set() };
      this.budget.set(k, b);
    }
    return b;
  }

  /** One more takeover of the student today; true once the day passes LEARNING_PLAYBACK.takeoversPerDayEvent (record it once). */
  noteTakeover(tenantId: number, studentId: number, now = new Date()): boolean {
    const k = `${tenantId}:${cairoToday(now)}:${studentId}`;
    const t = this.takeovers.get(k) ?? { n: 0, recorded: false };
    t.n++;
    this.takeovers.set(k, t);
    if (t.n > P.takeoversPerDayEvent && !t.recorded) {
      t.recorded = true;
      return true;
    }
    return false;
  }

  /** The day's key pace of the session's student (or staff member) for its video (security review #6). */
  paceOf(s: Pick<PlaySession, 'tenant' | 'studentId' | 'staffUserId' | 'mediaId' | 'startedAt'>, now = Date.now()): DayPace {
    const who = s.studentId !== null ? `s${s.studentId}` : `u${s.staffUserId}`;
    const k = `${s.tenant.id}:${cairoToday(new Date(now))}:${who}:${s.mediaId}`;
    let p = this.pace.get(k);
    if (!p) {
      p = { firstAt: Math.min(s.startedAt, now), firstServed: new Map(), newTimes: [], ripRecorded: false };
      this.pace.set(k, p);
    }
    return p;
  }

  /**
   * One more start of a video by the student today, or (media null) a start the start limit refused: true once a day
   * when it is time for the restart signal (more than LEARNING_PLAYBACK.restartsPerDayEvent starts of one video, or
   * any refused start) — the caller records a `takeover` event; `n` = the day's starts of that video.
   */
  noteRestart(tenantId: number, studentId: number, mediaId: number | null, now = new Date()): { record: boolean; n: number } {
    const k = `${tenantId}:${cairoToday(now)}:${studentId}`;
    const r = this.restarts.get(k) ?? { perMedia: new Map<number, number>(), recorded: false };
    this.restarts.set(k, r);
    const n = mediaId === null ? Math.max(0, ...r.perMedia.values()) : (r.perMedia.get(mediaId) ?? 0) + 1;
    if (mediaId !== null) r.perMedia.set(mediaId, n);
    const due = mediaId === null || n > P.restartsPerDayEvent;
    if (due && !r.recorded) {
      r.recorded = true;
      return { record: true, n };
    }
    return { record: false, n };
  }

  /** Tests only. */
  clearForTests(): void {
    this.bySid.clear();
    this.byStudent.clear();
    this.budget.clear();
    this.takeovers.clear();
    this.manifests.clear();
    this.starts.clear();
    this.lastGroups.clear();
    this.pace.clear();
    this.restarts.clear();
    this.maxSessions = MAX_SESSIONS;
  }

  /** A rendition's bandwidth in the session's manifest (0 when unknown). */
  static bandwidthOf(s: Pick<PlaySession, 'manifest'>, r: LrnRendition | null): number {
    return r ? (s.manifest.renditions.find((x) => x.name === r)?.bandwidth ?? 0) : 0;
  }
}
