/**
 * The counted quantities typed on a stock count «الجرد» (pure, no Angular; unit-tested in count-draft.spec.ts): a box
 * left empty is «لم يُعد بعد» (null: left as it is when posting), a whole number 0 … 1 000 000 is the shelf's count; a
 * scan of a line's barcode adds one copy to it. Only the lines whose value changed are sent.
 */
import { toLatinDigits, type InvCountLineDto } from '@ecms/shared';

/** '' → null (not counted); a whole number → it; anything else → undefined (invalid). */
export function parseCounted(raw: string): number | null | undefined {
  const s = toLatinDigits(raw.trim());
  if (!s) return null;
  if (!/^\d{1,7}$/.test(s)) return undefined;
  const n = Number(s);
  return n <= 1_000_000 ? n : undefined;
}

/** What a line's box shows: the typed text, else the stored count. */
export const countedText = (line: Pick<InvCountLineDto, 'id' | 'counted'>, draft: Readonly<Record<number, string>>): string =>
  draft[line.id] ?? (line.counted === null ? '' : String(line.counted));

/** The lines to send: every typed box whose value differs from the stored one (null when one is invalid). */
export function changedLines(lines: readonly InvCountLineDto[], draft: Readonly<Record<number, string>>): { lineId: number; counted: number | null }[] | null {
  const out: { lineId: number; counted: number | null }[] = [];
  for (const l of lines) {
    const raw = draft[l.id];
    if (raw === undefined) continue;
    const v = parseCounted(raw);
    if (v === undefined) return null;
    if (v !== l.counted) out.push({ lineId: l.id, counted: v });
  }
  return out;
}

/** A scanned barcode adds one copy to its line (the typed value, else the stored one, else 0); null when no line has it. */
export function scanIntoDraft(lines: readonly InvCountLineDto[], draft: Readonly<Record<number, string>>, barcode: string): { lineId: number; draft: Record<number, string> } | null {
  const line = lines.find((l) => l.barcode === barcode);
  if (!line) return null;
  const now = parseCounted(countedText(line, draft));
  return { lineId: line.id, draft: { ...draft, [line.id]: String((typeof now === 'number' ? now : 0) + 1) } };
}

/** Lines matching a filter text (name or barcode; Arabic as typed). */
export function filterLines(lines: readonly InvCountLineDto[], text: string): readonly InvCountLineDto[] {
  const q = text.trim().toLowerCase();
  if (!q) return lines;
  return lines.filter((l) => l.name.toLowerCase().includes(q) || l.barcode.toLowerCase().includes(q));
}
