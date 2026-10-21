/**
 * OWNER: L-W2. The «الإتاحة» tab's pure rules (access-model.spec.ts): which kinds a user may add (money kinds need
 * learning:manage + canSeeBalances), the fields each kind needs (the API's normalize(): a group; a teacher + subject +
 * grade; a grade (± subject); the paid kinds' scope and, for paid_month, the first day of a month), the months offered,
 * and the input sent (a kind's own columns only, the others null).
 */
import {
  LRN_ACCESS_KINDS, LRN_MONEY_ACCESS_KINDS, cairoToday, type LrnAccessKind, type LrnAccessRuleDto, type LrnAccessRuleInput, type LrnAccessScope,
} from '@ecms/shared';

export interface RuleDraft {
  /** a saved rule's id, or a negative local id */
  id: number;
  unitId: number | null;
  kind: LrnAccessKind;
  scope: LrnAccessScope | null;
  groupId: number | null;
  teacherId: number | null;
  subjectId: number | null;
  gradeId: number | null;
  periodMonth: string | null;
  startsOn: string | null;
  endsOn: string | null;
  active: boolean;
  masked: boolean;
}

export const isMoneyKind = (k: LrnAccessKind): boolean => LRN_MONEY_ACCESS_KINDS.includes(k);

/** The kinds a user may add (money kinds only with canSeeBalances + learning:manage). */
export const kindsFor = (money: boolean): LrnAccessKind[] => LRN_ACCESS_KINDS.filter((k) => money || !isMoneyKind(k));

/** The column set a kind (with its scope) needs. */
export function needs(kind: LrnAccessKind, scope: LrnAccessScope | null): ('groupId' | 'teacherId' | 'subjectId' | 'gradeId' | 'scope' | 'periodMonth')[] {
  const byScope = (s: LrnAccessScope | null): ('groupId' | 'teacherId' | 'subjectId' | 'gradeId')[] =>
    s === 'group' ? ['groupId'] : s === 'family' ? ['teacherId', 'subjectId', 'gradeId'] : s === 'grade' ? ['gradeId'] : [];
  switch (kind) {
    case 'all_students': return [];
    case 'group': return ['groupId'];
    case 'group_family': return ['teacherId', 'subjectId', 'gradeId'];
    case 'grade': return ['gradeId'];
    case 'paid_month': return ['scope', 'periodMonth', ...byScope(scope)];
    case 'paid_full': return ['scope', ...byScope(scope)];
  }
}

/** The missing fields of a draft (empty = it can be sent). */
export function missing(d: RuleDraft): string[] {
  if (d.masked) return [];
  const out: string[] = needs(d.kind, d.scope).filter((k) => d[k] === null || d[k] === '');
  if (d.startsOn && d.endsOn && d.endsOn < d.startsOn) out.push('endsOn');
  return out;
}

/** The API input of a draft: only the kind's own columns (a masked rule goes back as it came). */
export function toInput(d: RuleDraft): LrnAccessRuleInput {
  const keep = new Set<string>(needs(d.kind, d.scope));
  if (d.kind === 'grade' || (isMoneyKind(d.kind) && d.scope === 'grade')) keep.add('subjectId');
  const pick = <K extends 'groupId' | 'teacherId' | 'subjectId' | 'gradeId'>(k: K) => (keep.has(k) ? d[k] : null);
  return {
    ...(d.id > 0 ? { id: d.id } : {}),
    unitId: d.unitId, kind: d.kind, scope: isMoneyKind(d.kind) ? d.scope : null,
    groupId: pick('groupId'), teacherId: pick('teacherId'), subjectId: pick('subjectId'), gradeId: pick('gradeId'),
    periodMonth: d.kind === 'paid_month' ? d.periodMonth : null, startsOn: d.startsOn, endsOn: d.endsOn, active: d.active,
  } as LrnAccessRuleInput;
}

export const fromDto = (r: LrnAccessRuleDto): RuleDraft => ({ ...r });

export function blankDraft(id: number): RuleDraft {
  return { id, unitId: null, kind: 'group', scope: null, groupId: null, teacherId: null, subjectId: null, gradeId: null, periodMonth: null, startsOn: null, endsOn: null, active: true, masked: false };
}

/** The months a paid_month rule offers: six back and six ahead of this Cairo month, as 'YYYY-MM-01'. */
export function monthChoices(today: string = cairoToday()): string[] {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const out: string[] = [];
  for (let d = -6; d <= 6; d++) {
    const t = new Date(Date.UTC(y, m - 1 + d, 1));
    out.push(`${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-01`);
  }
  return out;
}

/** «أكتوبر 2026» / «October 2026» */
export const monthLabel = (ym01: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym01}T00:00:00Z`));
