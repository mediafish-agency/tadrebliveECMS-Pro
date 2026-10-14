/**
 * One answer time for every phone (A6; docs/SAAS-DESIGN.md §7: «identical response for unknown phones … response timing
 * is equalized»). The code request does the same work for a linked and an unknown phone (the challenge is created and
 * counted either way; the delivery runs in the background), and on top of that no answer — success or error — leaves
 * before a fixed floor, so what is left of the difference (an index hit or miss) never shows.
 */
import { performance } from 'node:perf_hooks';

/** The floor of POST /api/portal/auth/request, ms: above the path's own time on the production DB round trips. */
export const PORTAL_REQUEST_FLOOR_MS = 300;

let floorMs = PORTAL_REQUEST_FLOOR_MS;

/** Tests only: another floor (0 = none); null = PORTAL_REQUEST_FLOOR_MS. */
export function setPortalRequestFloorForTests(ms: number | null): void {
  floorMs = ms ?? PORTAL_REQUEST_FLOOR_MS;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Run `fn`; its result or error is released no sooner than the floor after the start. */
export async function withTimingFloor<T>(fn: () => Promise<T>): Promise<T> {
  const until = performance.now() + floorMs;
  try {
    return await fn();
  } finally {
    const left = until - performance.now();
    if (left > 0) await sleep(left);
  }
}
