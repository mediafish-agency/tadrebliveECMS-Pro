/**
 * The console's own host (docs/PHASE7-PLAN.md §A.1): this deployment's platform hosts, their origins, and the invariant
 * ecms-site's browser tags depend on. Pure functions of the env (config/env.ts CONSOLE_HOST, CONSOLE_ALSO_ON_PLATFORM).
 */
import { env, type Env } from '../../config/env.js';
import { publicUrl, type PlatformHosts } from './host.js';

type HostEnv = Pick<Env, 'NODE_ENV' | 'PLATFORM_HOST' | 'DEV_WEB_PORT' | 'CONSOLE_HOST' | 'CONSOLE_ALSO_ON_PLATFORM'>;

/** The hosts core/tenancy/host.ts classifyRequest() decides with. */
export const platformHosts = (e: HostEnv = env()): PlatformHosts => ({
  platformHost: e.PLATFORM_HOST, consoleHost: e.CONSOLE_HOST ?? null, consoleAlsoOnPlatform: e.CONSOLE_ALSO_ON_PLATFORM,
});

/**
 * THE INVARIANT (§A.1): the console has a host of its own AND the platform host no longer serves it. Only then may
 * ecms-site emit a third-party browser tag on the marketing origin: no platform-owner session can exist there.
 */
export const consoleIsolated = (e: Pick<Env, 'CONSOLE_HOST' | 'CONSOLE_ALSO_ON_PLATFORM'> = env()): boolean => !!e.CONSOLE_HOST && !e.CONSOLE_ALSO_ON_PLATFORM;

/** The marketing site's origin: https://ecms.tadreb.live (development: http://<PLATFORM_HOST>:<DEV_WEB_PORT>). */
export const siteOrigin = (e: HostEnv = env()): string => publicUrl(e.PLATFORM_HOST.toLowerCase(), e.NODE_ENV === 'production', e.DEV_WEB_PORT);

/** The console's origin when it has a host of its own (https://admin.ecms.tadreb.live), else null (then `<siteOrigin>/admin`). */
export const consoleOrigin = (e: HostEnv = env()): string | null =>
  e.CONSOLE_HOST ? publicUrl(e.CONSOLE_HOST, e.NODE_ENV === 'production', e.DEV_WEB_PORT) : null;
