/**
 * Lessons from other platforms («فيديو من منصة أخرى»; Phase 9b player-embeds; docs/CONTRACTS.md «Phase 9b — step 0»,
 * @ecms/shared learning/embed.ts). The API is the truth: what staff paste (a share link or an embed code,
 * LrnEmbedInput) is parsed HERE with parseLrnEmbed() and only its result is stored — never the pasted text, never HTML.
 *  - a YouTube VIDEO stays the `youtube` kind (`youtube_id` + `embed` for its start / title); any other platform is
 *    kind `embed` (create corrects the kind, patch refuses a mismatch: 422 learn_embed_invalid {reason:'unsupported'});
 *  - `blockedHosts` = the platform's own hosts (TENANT_BASE_DOMAIN with every center's subdomain, PLATFORM_HOST,
 *    CONSOLE_HOST) + THIS center's domains (its subdomain and custom domains, any state): a frame of our own origin
 *    with `allow-scripts allow-same-origin` would escape its sandbox;
 *  - the read side (staff DTOs, the learner's lesson) never returns a frame the parser would not make of its own src
 *    (isCanonicalLrnEmbed with the same hosts): such a row reads as `embed: null` (the facade shows nothing to frame);
 *  - publishing a NON-YouTube embed lesson needs the owner's processor addendum v2
 *    (LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION): the lesson's publish answers 409 learn_embed_notice_required, a
 *    course's publish lists `embed_notice` among its checks. A YouTube lesson never needs it.
 */
import { eq, sql } from 'drizzle-orm';
import {
  LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION, LRN_EMBED_PROVIDERS, LRN_YOUTUBE_ID_RE, isCanonicalLrnEmbed, parseLrnEmbed, youtubeLrnEmbed,
  type LrnEmbed, type LrnEmbedCheckResponse, type LrnEmbedProvider, type LrnLessonKind,
} from '@ecms/shared';
import { env } from '../../config/env.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { tenantDomains } from '../../db/platform.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one } from '../../modules/billing/sql.js';
import { learnError } from '../learning-http.js';
import type { EmbedInputBody } from './schemas.js';

/** A center's domains change rarely: kept this long per process (a new custom domain is refused within a minute). */
const DOMAINS_TTL_MS = 60_000;
const domainCache = new Map<number, { at: number; hosts: string[] }>();

/** The platform's own hosts (every center's subdomain is under TENANT_BASE_DOMAIN). */
function platformHosts(): string[] {
  const e = env();
  return [e.TENANT_BASE_DOMAIN, e.PLATFORM_HOST, e.CONSOLE_HOST].filter((h): h is string => typeof h === 'string' && h.trim() !== '').map((h) => h.trim().toLowerCase());
}

/** The hosts a lesson may never frame: the platform's and this center's (fail-closed: a read error blocks nothing more but is not cached). */
export async function embedBlockedHosts(tenantId: number | null | undefined = maybeCtx()?.tenant?.id): Promise<string[]> {
  const own = platformHosts();
  if (!tenantId) return own;
  const hit = domainCache.get(tenantId);
  if (hit && Date.now() - hit.at < DOMAINS_TTL_MS) return [...own, ...hit.hosts];
  try {
    const rows = await platformDb().select({ domain: tenantDomains.domain }).from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId));
    const hosts = [...new Set(rows.map((r) => r.domain.trim().toLowerCase()).filter(Boolean))];
    domainCache.set(tenantId, { at: Date.now(), hosts });
    return [...own, ...hosts];
  } catch {
    return own;
  }
}

/** Forget the cached domains (specs; a domain change takes effect within DOMAINS_TTL_MS otherwise). */
export function forgetEmbedHosts(): void {
  domainCache.clear();
}

/** What a paste becomes: the kind to store, the frame, YouTube's id. */
export interface ParsedEmbed {
  kind: 'youtube' | 'embed';
  embed: LrnEmbed;
  youtubeId: string | null;
}

/** Parse a paste (422 learn_embed_invalid {reason} when refused). */
export function parseEmbedInput(b: EmbedInputBody, blockedHosts: readonly string[]): ParsedEmbed {
  const r = parseLrnEmbed(b.input, { blockedHosts, title: b.title ?? null, aspect: b.aspect ?? null });
  if (!r.ok) throw learnError('learn_embed_invalid', { reason: r.error });
  return r.youtubeId ? { kind: 'youtube', embed: r.embed, youtubeId: r.youtubeId } : { kind: 'embed', embed: r.embed, youtubeId: null };
}

/** POST LEARNING_PATHS.embedCheck: the editor's server-side preview (nothing saved). */
export async function checkEmbed(b: EmbedInputBody): Promise<LrnEmbedCheckResponse> {
  const r = parseLrnEmbed(b.input, { blockedHosts: await embedBlockedHosts(), title: b.title ?? null, aspect: b.aspect ?? null });
  if (!r.ok) return { ok: false, embed: null, kind: null, reason: r.error };
  return { ok: true, embed: r.embed, kind: r.youtubeId ? 'youtube' : 'embed', reason: null };
}

/**
 * The frame a lesson shows (its DTOs): an `embed` lesson's stored frame when canonical; a `youtube` lesson's stored
 * frame when canonical AND of its own video, else youtubeLrnEmbed(youtube_id); null for every other kind (and for a
 * frame that fails the check).
 */
export function lessonEmbed(l: { kind: LrnLessonKind; embed: unknown; youtubeId: string | null }, blockedHosts: readonly string[]): LrnEmbed | null {
  if (l.kind === 'embed') return isCanonicalLrnEmbed(l.embed, { blockedHosts }) && l.embed.provider !== 'youtube' ? l.embed : null;
  if (l.kind !== 'youtube' || !l.youtubeId || !LRN_YOUTUBE_ID_RE.test(l.youtubeId)) return null;
  if (isCanonicalLrnEmbed(l.embed, { blockedHosts }) && l.embed.provider === 'youtube') {
    const again = parseLrnEmbed(l.embed.src);
    if (again.ok && again.youtubeId === l.youtubeId) return l.embed;
  }
  return youtubeLrnEmbed(l.youtubeId);
}

/** The outline's platform chip (a known provider only). */
export const embedProviderOf = (kind: LrnLessonKind, provider: string | null, youtubeId: string | null): LrnEmbedProvider | null => {
  if (kind === 'youtube') return youtubeId ? 'youtube' : null;
  if (kind !== 'embed' || !provider) return null;
  return (LRN_EMBED_PROVIDERS as readonly string[]).includes(provider) && provider !== 'youtube' ? (provider as LrnEmbedProvider) : null;
};

/** Has the owner accepted the processor addendum that names other platforms (v2)? */
export async function embedsNoticeAccepted(conn: TenantConn): Promise<boolean> {
  const r = await one<{ v: number | null }>(conn, sql`select processor_notice_version as v from lrn_settings where id = 1`);
  return (r?.v ?? 0) >= LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION;
}
