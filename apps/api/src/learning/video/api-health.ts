/**
 * The API's own health as the transcoding worker's guard rails read it (GET WORKER_PATHS.config `api`;
 * docs/PHASE9-LMS-PLAN.md §5.6 «API health»): the rolling 60-s p95 of request durations (core/http/request-log.ts),
 * this process's RSS, the cgroup's MemoryMax (cgroup v2 `memory.max` of the API's unit; 0 = unlimited / unknown) and
 * the memory pressure (`/proc/pressure/memory` some avg10). The worker pauses when the p95 passes 300 ms or the RSS 85 %
 * of MemoryMax. Linux files are read at most every 10 s; anything unreadable is 0 (never an error).
 */
import { readFileSync } from 'node:fs';
import { rollingP95 } from '../../core/http/request-log.js';

let fsCache: { at: number; memMax: number; psi: number } | null = null;

const readNum = (path: string, parse: (s: string) => number): number => {
  try {
    const v = parse(readFileSync(path, 'utf8'));
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
};

/** cgroup v2: this process's cgroup (`0::/system.slice/ecms-api.service`) → its memory.max (bytes; `max` = 0). */
function cgroupMemMax(): number {
  let own = '';
  try {
    own = readFileSync('/proc/self/cgroup', 'utf8').split('\n').find((l) => l.startsWith('0::'))?.slice(3).trim() ?? '';
  } catch {
    return 0;
  }
  if (!own || own.includes('..')) return 0;
  return readNum(`/sys/fs/cgroup${own === '/' ? '' : own}/memory.max`, (s) => (s.trim() === 'max' ? 0 : Number(s.trim())));
}

/** `some avg10=1.23 …` of /proc/pressure/memory (percent). */
export const parsePsiSome10 = (s: string): number => {
  const m = /^some\s+avg10=([0-9.]+)/m.exec(s);
  return m ? Number(m[1]) : 0;
};

export interface ApiHealth {
  p95Ms: number;
  rssBytes: number;
  memMaxBytes: number;
  psiMemSome10: number;
}

export function apiHealth(now = Date.now()): ApiHealth {
  if (!fsCache || now - fsCache.at > 10_000) {
    fsCache = { at: now, memMax: cgroupMemMax(), psi: readNum('/proc/pressure/memory', parsePsiSome10) };
  }
  return { p95Ms: Math.round(rollingP95(now) * 10) / 10, rssBytes: process.memoryUsage.rss(), memMaxBytes: fsCache.memMax, psiMemSome10: fsCache.psi };
}
