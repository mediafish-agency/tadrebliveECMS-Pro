/**
 * «طلبات الالتحاق» → «تسجيل طالب جديد بهذه البيانات» (docs/SAAS-DESIGN.md §6 «Inquiries»): the student form opened
 * with what the inquiry holds, never a student created by itself. Pure; the form route takes the values as
 * `?defaults=` (engine/form/form-shell.ts, base64url JSON).
 */
import { whatsappNumber } from '@ecms/shared';

type Rec = Record<string, unknown>;

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const isM2o = (v: unknown): v is { id: number; display: string } => !!v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'number';

/**
 * The student form's values from an inquiry record: the student's name, the guardian's name, the mobile numbers (the
 * inquiry's one number is the guardian's when only a guardian is named, else the student's), the grade, and a note
 * naming the inquiry. Only what the inquiry holds; everything else stays as the form starts.
 */
export function studentDefaultsFrom(inq: Rec, note: string | null = null): Rec {
  const out: Rec = {};
  const name = text(inq['studentName']);
  if (name) out['nameAr'] = name;
  const guardian = text(inq['guardianName']);
  if (guardian) out['guardianName'] = guardian;
  const phone = text(inq['phoneE164']);
  const guardianPhone = text(inq['guardianPhoneE164']);
  if (guardianPhone) {
    if (phone && phone !== guardianPhone) out['phone'] = phone;
    out['guardianPhone'] = guardianPhone;
  } else if (phone) {
    if (guardian) out['guardianPhone'] = phone;
    else out['phone'] = phone;
  }
  const grade = inq['gradeId'];
  if (isM2o(grade)) out['gradeId'] = { id: grade.id, display: grade.display };
  else if (typeof grade === 'number') out['gradeId'] = grade;
  const parts = [note, text(inq['message'])].filter((p): p is string => !!p);
  if (parts.length) out['notes'] = parts.join('\n');
  return out;
}

/** wa.me link of an inquiry's number (E.164 → digits); null without a number. */
export function inquiryWhatsapp(e164: unknown): string | null {
  const digits = typeof e164 === 'string' ? whatsappNumber(e164) : '';
  return digits ? `https://wa.me/${digits}` : null;
}

/**
 * The student form's values from A5's prefill (GET inquiries/:id/prefill): its values as they are, empty ones left out
 * so the form keeps its own defaults.
 */
export function prefillDefaults(p: { values: Record<string, unknown> }): Rec {
  const out: Rec = {};
  for (const [k, v] of Object.entries(p.values ?? {})) if (v !== null && v !== undefined && v !== '') out[k] = v;
  return out;
}
