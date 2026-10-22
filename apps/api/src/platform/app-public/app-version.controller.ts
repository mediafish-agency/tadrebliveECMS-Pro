/**
 * The «ECMS Pro» app's update gate (P8-A4; docs/PHASE8-APPS-PLAN.md §2.10; CONTRACTS «Phase 8 — step 0»):
 *   GET MOBILE_PATHS.publicApp.version?platform=ios|android&version=x.y.z&build=n → AppVersionDto
 * `@Public() @AnyHost() @SiteSafe() @SkipThrottle()` and NO @MobileApi: every host answers it (a center's, the marketing
 * host — Caddy's allowlist lets `/api/public/*` through — and the console's), whether or not the app is listed for a
 * center, so an app that cannot reach anything else still learns it must update.
 *
 * The data is the platform setting `app_release` (the console's «التطبيقات»), read once per process every
 * MOBILE_LIMITS.versionCacheSec (5 minutes); the answer carries `Cache-Control: public, max-age=300` too. The status is
 * @ecms/shared appVersionStatus(): `force` below `min`, `soft` below `soft` (or `latest` when `soft` is null), else `ok`.
 * ANY FAILURE ANSWERS `ok` — a setting that cannot be read (not cached: the next request reads again), a value that is
 * not a version, an unknown platform, a malformed or missing query (always 200, never a validation error): an outage or a
 * typo must never lock users out of the app (the moodleapp lesson). `latest` / `min` are given only when they are
 * versions, `storeUrl` only when it is an https link on that platform's store host (isStoreUrl), `notes` only when set.
 * `build` is accepted and ignored (the stores order builds, the gate compares versions).
 */
import { Controller, Get, Query, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  AppVersionQuerySchema, DEFAULT_PLATFORM_SETTINGS, MOBILE_LIMITS, MOBILE_PLATFORMS, appVersionStatus, isSemver, isStoreUrl, type AppReleaseSetting,
  type AppVersionDto, type MobilePlatform,
} from '@ecms/shared';
import { AnyHost, Public, SiteSafe } from '../../auth/decorators.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { platformDb } from '../../db/platform-db.js';

/** The answer's Cache-Control: the same five minutes the process keeps the setting. */
export const APP_VERSION_CACHE_CONTROL = `public, max-age=${MOBILE_LIMITS.versionCacheSec}`;

let cached: { at: number; value: AppReleaseSetting } | null = null;
let inflight: Promise<AppReleaseSetting | null> | null = null;

/** `app_release` (cached 5 minutes), or null when it cannot be read (not cached). Never throws. */
export async function appReleaseSetting(): Promise<AppReleaseSetting | null> {
  if (cached && Date.now() - cached.at < MOBILE_LIMITS.versionCacheSec * 1000) return cached.value;
  inflight ??= getSetting('app_release', platformDb())
    .then((value) => {
      cached = { at: Date.now(), value };
      return value;
    })
    .catch(() => null)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Forget the cached setting (tests; a console save reaches the answer within the 5 minutes otherwise). */
export function invalidateAppReleaseSetting(): void {
  cached = null;
}

const NOTHING: AppVersionDto = { status: 'ok', latest: null, min: null, storeUrl: null };

/** The answer for a query (any shape) and the setting (null: unreadable). Pure; never throws. */
export function appVersionAnswer(rel: AppReleaseSetting | null, query: unknown): AppVersionDto {
  const q = query && typeof query === 'object' ? (query as Record<string, unknown>) : {};
  const parsed = AppVersionQuerySchema.safeParse(q);
  const platform = parsed.success
    ? parsed.data.platform
    : typeof q['platform'] === 'string' && (MOBILE_PLATFORMS as readonly string[]).includes(q['platform']) ? (q['platform'] as MobilePlatform) : null;
  if (!rel || !platform) return { ...NOTHING };
  const p = rel[platform] ?? DEFAULT_PLATFORM_SETTINGS.app_release[platform];
  const out: AppVersionDto = {
    // a malformed version (no valid query) is `ok`: appVersionStatus refuses to judge what is not a version
    status: parsed.success ? appVersionStatus(p, parsed.data.version) : 'ok',
    latest: isSemver(p.latest) ? p.latest : null,
    min: isSemver(p.min) ? p.min : null,
    storeUrl: typeof p.storeUrl === 'string' && isStoreUrl(platform, p.storeUrl) ? p.storeUrl : null,
  };
  if (rel.notes && (rel.notes.ar || rel.notes.en)) out.notes = rel.notes;
  return out;
}

@Controller()
export class AppVersionController {
  @Public()
  @AnyHost()
  @SiteSafe()
  @SkipThrottle()
  @Get('api/public/app/version')
  async version(@Query() query: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<AppVersionDto> {
    res.setHeader('Cache-Control', APP_VERSION_CACHE_CONTROL);
    try {
      return appVersionAnswer(await appReleaseSetting(), query);
    } catch {
      return { ...NOTHING };
    }
  }
}
