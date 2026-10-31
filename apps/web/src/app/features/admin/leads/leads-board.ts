/**
 * Pure rules of the leads pipeline board «لوحة متابعة العملاء المحتملين» (docs/SAAS-DESIGN.md §5.6): the columns
 * (one per LEAD_STATUSES), a card's follow-up urgency, and the optimistic move of a card between columns (undone if
 * the API refuses). Unit-tested in leads-board.spec.ts.
 */
import { LEAD_CLOSED_STATUSES, LEAD_STATUSES, type LeadStatus, type M2O } from '@ecms/shared';

/** The fields the board reads from the engine model `lead` (registry/platform.ts). */
export const LEAD_CARD_FIELDS = ['number', 'name', 'phoneE164', 'centerName', 'kind', 'status', 'assignedTo', 'nextFollowUpAt', 'createdAt', 'lastInboundAt', 'signupStage'];

export interface LeadCard {
  id: number;
  number: string | null;
  name: string;
  phoneE164: string | null;
  centerName: string | null;
  kind: string;
  status: LeadStatus;
  assignedTo: M2O | null;
  nextFollowUpAt: string | null;
  createdAt: string | null;
  lastInboundAt: string | null;
  signupStage: string | null;
}

export interface BoardColumn {
  status: LeadStatus;
  closed: boolean;
  cards: LeadCard[];
}

const isStatus = (s: unknown): s is LeadStatus => (LEAD_STATUSES as readonly unknown[]).includes(s);

/**
 * Cards grouped by status, in LEAD_STATUSES order. «جديد»: whoever contacted us last comes first, so a reopened lead is on
 * top. The other columns: the earliest follow-up first (a lead without one after those that have one), then the latest
 * contact. An unknown status lands in «جديد».
 */
export function boardColumns(leads: readonly LeadCard[]): BoardColumn[] {
  const by = new Map<LeadStatus, LeadCard[]>(LEAD_STATUSES.map((s) => [s, []]));
  for (const l of leads) by.get(isStatus(l.status) ? l.status : 'new')!.push(l);
  return LEAD_STATUSES.map((status) => ({
    status,
    closed: (LEAD_CLOSED_STATUSES as readonly string[]).includes(status),
    cards: by.get(status)!.sort(status === 'new' ? byLastContact : byFollowUp),
  }));
}

function byFollowUp(a: LeadCard, b: LeadCard): number {
  if (a.nextFollowUpAt && b.nextFollowUpAt) return a.nextFollowUpAt.localeCompare(b.nextFollowUpAt) || byLastContact(a, b);
  if (a.nextFollowUpAt) return -1;
  if (b.nextFollowUpAt) return 1;
  return byLastContact(a, b);
}

function byLastContact(a: LeadCard, b: LeadCard): number {
  return (b.lastInboundAt ?? '').localeCompare(a.lastInboundAt ?? '') || b.id - a.id;
}

/** Board after moving a card to another status (the card keeps its data; columns re-sort). */
export function moveCard(columns: readonly BoardColumn[], id: number, to: LeadStatus): BoardColumn[] {
  const card = columns.flatMap((c) => c.cards).find((c) => c.id === id);
  if (!card || card.status === to) return [...columns];
  const moved = { ...card, status: to };
  return boardColumns(columns.flatMap((c) => c.cards).map((c) => (c.id === id ? moved : c)));
}

export type FollowUp = 'overdue' | 'today' | 'later';

/** How urgent a follow-up is at `now` (Cairo calendar day from the ISO timestamps); null without one. */
export function followUpState(nextFollowUpAt: string | null | undefined, now: Date, today: string): FollowUp | null {
  if (!nextFollowUpAt) return null;
  const at = new Date(nextFollowUpAt);
  if (Number.isNaN(at.getTime())) return null;
  if (at.getTime() < now.getTime()) return 'overdue';
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  return day === today ? 'today' : 'later';
}

/** Cards matching a free-text filter (name, center, phone digits, number), case- and diacritics-insensitive enough for a board. */
export function filterCards(leads: readonly LeadCard[], q: string): LeadCard[] {
  const s = q.trim().toLowerCase();
  if (!s) return [...leads];
  const digits = s.replace(/\D/g, '');
  return leads.filter((l) =>
    [l.name, l.centerName, l.number].some((v) => !!v && v.toLowerCase().includes(s)) ||
    (digits.length >= 3 && !!l.phoneE164 && l.phoneE164.replace(/\D/g, '').includes(digits)));
}
