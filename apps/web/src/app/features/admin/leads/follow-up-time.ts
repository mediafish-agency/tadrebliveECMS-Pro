/**
 * A follow-up appointment typed as an Africa/Cairo date + time («موعد المتابعة») ↔ the ISO timestamp the API stores
 * (`leads.next_follow_up_at`, `lead_activities.due_at`, timestamptz). Cairo observes summer time (UTC+3 from the last
 * Friday of April to the last Thursday of October, else UTC+2), so the offset is read from Intl for that instant.
 * Pure; unit-tested in follow-up-time.spec.ts.
 */
const CAIRO = 'Africa/Cairo';

/** Cairo's UTC offset in minutes at an instant (e.g. 180 in summer, 120 in winter). */
export function cairoOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: CAIRO, timeZoneName: 'longOffset' }).formatToParts(at);
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+02:00';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 120;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** 'YYYY-MM-DD' + 'HH:mm' in Cairo → ISO UTC timestamp; null when either is missing or malformed. */
export function cairoLocalToIso(date: string | null | undefined, time: string | null | undefined): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = time && /^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : null;
  if (!t) return null;
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = t.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // the offset at the guessed instant, then once more at the corrected one (the change-over hours)
  let utc = wall - cairoOffsetMinutes(new Date(wall - 120 * 60_000)) * 60_000;
  utc = wall - cairoOffsetMinutes(new Date(utc)) * 60_000;
  return new Date(utc).toISOString();
}

/** ISO timestamp → its Cairo date and time ('YYYY-MM-DD', 'HH:mm'); null for null / invalid. */
export function isoToCairoLocal(iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}
