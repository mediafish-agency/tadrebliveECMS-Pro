/** OWNER: video-core (Phase 9b, L-C2). The console's video pages' formatting (pure; learning-console.spec.ts). */

/** Seconds as «h:mm» (Western digits), for the ETAs and the active time. */
export const hm = (sec: number | null): string => {
  if (sec === null || !Number.isFinite(sec)) return '—';
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
/** Bytes as GB with one decimal. */
export const gb = (b: number | null): string => (b === null ? '—' : `${(b / 1024 ** 3).toFixed(1)} GB`);

/** A share of a limit, in %, for the meters (pure). */
export const share = (used: number, limit: number): number => (limit > 0 ? Math.round((used / limit) * 100) : 0);
