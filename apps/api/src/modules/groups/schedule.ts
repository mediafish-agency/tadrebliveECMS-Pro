/** Group weekly schedule (groups.schedule jsonb): validation and occurrence expansion. Pure. */
import { addDays, weekdayOf, type ScheduleSlot } from '@ecms/shared';

export type ScheduleError = 'schedule_invalid' | 'slot_day' | 'slot_time' | 'slot_order' | 'slot_overlap';

const TIME_RE = /^(\d{1,2}):(\d{2})(?::\d{2})?$/;

/** '4:00' / '16:00:00' → '04:00' / '16:00'; null when not a valid 24h time. */
export function normalizeTime(raw: unknown): string | null {
  const m = typeof raw === 'string' ? TIME_RE.exec(raw.trim()) : null;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export type ScheduleCheck = { ok: true; slots: ScheduleSlot[] } | { ok: false; code: ScheduleError; index: number };

/**
 * Validate and normalize slots: day 0..6 (JS getDay, 6 = Saturday), start/end 'HH:mm', end > start,
 * no overlapping slots on the same day. Sorted Saturday-first then by start time.
 */
export function validateSchedule(raw: unknown): ScheduleCheck {
  if (raw == null) return { ok: true, slots: [] };
  if (!Array.isArray(raw)) return { ok: false, code: 'schedule_invalid', index: -1 };
  const slots: ScheduleSlot[] = [];
  for (const [index, s] of raw.entries()) {
    if (!s || typeof s !== 'object') return { ok: false, code: 'schedule_invalid', index };
    const o = s as Record<string, unknown>;
    const day = Number(o['day']);
    if (!Number.isInteger(day) || day < 0 || day > 6) return { ok: false, code: 'slot_day', index };
    const start = normalizeTime(o['start']);
    const end = normalizeTime(o['end']);
    if (!start || !end) return { ok: false, code: 'slot_time', index };
    if (end <= start) return { ok: false, code: 'slot_order', index };
    const roomId = o['roomId'] == null || o['roomId'] === '' ? null : Number(o['roomId']);
    slots.push({ day, start, end, ...(roomId && Number.isInteger(roomId) ? { roomId } : {}) });
  }
  const egDay = (d: number) => (d + 1) % 7; // Saturday first
  slots.sort((a, b) => egDay(a.day) - egDay(b.day) || a.start.localeCompare(b.start));
  for (let i = 1; i < slots.length; i++) {
    const prev = slots[i - 1]!;
    const cur = slots[i]!;
    if (prev.day === cur.day && cur.start < prev.end) return { ok: false, code: 'slot_overlap', index: i };
  }
  return { ok: true, slots };
}

export const SCHEDULE_MESSAGES: Record<ScheduleError, { ar: string; en: string }> = {
  schedule_invalid: { ar: 'مواعيد المجموعة غير صحيحة', en: 'Invalid schedule' },
  slot_day: { ar: 'اختر يومًا صحيحًا للموعد', en: 'Pick a valid weekday for the slot' },
  slot_time: { ar: 'يجب أن يكون الوقت بهذا الشكل: 16:00', en: 'Time must look like 16:00' },
  slot_order: { ar: 'يجب أن يكون وقت النهاية بعد وقت البداية', en: 'End time must be after start time' },
  slot_overlap: { ar: 'يوجد موعدان متداخلان في اليوم نفسه', en: 'Two slots overlap on the same day' },
};

export interface Occurrence {
  date: string;
  start: string;
  end: string;
  roomId: number | null;
}

/** Hard cap on how many days one generation call may expand. */
export const MAX_RANGE_DAYS = 400;

/** Every (date, slot) between from..to inclusive whose weekday matches, skipping holidays. */
export function sessionOccurrences(slots: readonly ScheduleSlot[], from: string, to: string, holidays: readonly string[] = []): Occurrence[] {
  if (!slots.length || to < from) return [];
  const off = new Set(holidays);
  const out: Occurrence[] = [];
  for (let d = from, n = 0; d <= to && n <= MAX_RANGE_DAYS; d = addDays(d, 1), n++) {
    if (off.has(d)) continue;
    const wd = weekdayOf(d);
    for (const s of slots) {
      if (s.day === wd) out.push({ date: d, start: s.start, end: s.end, roomId: s.roomId ?? null });
    }
  }
  return out;
}
