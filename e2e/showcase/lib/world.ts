/**
 * The showcase's world (docs/SHOWCASE.md): the isolated stack of scripts/showcase/stack.sh, the fictitious center
 * «مركز النور التعليمي» the seed builds on it, and the facts the seed hands to the capture specs
 * (.tmp/showcase/seed.json). One module for the seed, the shots, the clips and prepare, so they never disagree.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const OUT = resolve(ROOT, '.tmp/showcase');

const env = (k: string): string | undefined => process.env[k]?.trim() || undefined;
const port = (k: string, d: number): number => Number(env(k) ?? d);

export const PORTS = {
  api: port('SHOWCASE_API_PORT', 3390), site: port('SHOWCASE_SITE_PORT', 3490), odoo: port('SHOWCASE_ODOO_PORT', 3590),
  door: port('SHOWCASE_DOOR_PORT', 4490), meta: port('SHOWCASE_META_PORT', 3690), lms: port('SHOWCASE_LMS_PORT', 3691),
  s3: port('SHOWCASE_S3_PORT', 3692), cdnFront: port('SHOWCASE_CDN_FRONT_PORT', 3694),
} as const;

/** the stack's platform database (scripts/showcase/stack.sh SHOWCASE_DB): the seed's two setup-only SQL steps use it */
export const PLATFORM_DB = env('SHOWCASE_DB') ?? 'ecms_platform_showcase';
/**
 * the transcode worker's fixed DEVELOPMENT token (stack.sh: base64url of sha256("ecms-showcase-worker"), 43 characters);
 * the seed holds a video «قيد المعالجة» with it (the worker protocol, e2e's FakeWorker)
 */
export const WORKER_TOKEN = createHash('sha256').update('ecms-showcase-worker').digest('base64url');

export const SLUG = env('SHOWCASE_SLUG') ?? 'alnour';
/** the platform host and the center host at the door */
export const PLATFORM_URL = `http://ecms.localhost:${PORTS.door}`;
/** the console's own host (production's shape since Phase 7: the API's CONSOLE_HOST) */
export const CONSOLE_URL = `http://admin.ecms.localhost:${PORTS.door}`;
export const CENTER_URL = `http://${SLUG}.ecms.localhost:${PORTS.door}`;
/**
 * The same center on two more hosts, for the flows that change a center for good (the checkout, the starter site, the
 * import): a trial and one with a pending Pay-at-Fawry reference. lib/present.ts shows each as alnour.ecms.tadreb.live.
 */
export const TWINS = {
  trial: { slug: 'nour-trial', owner: '01000000013' },
  fawry: { slug: 'nour-fawry', owner: '01000000014' },
  /** Phase 10: paying on «الباقة الأساسية», the 19th day of its month (the upgrade's days-left quote) */
  basic: { slug: 'nour-basic', owner: '01000000015' },
} as const;
export const twinUrl = (slug: string): string => `http://${slug}.ecms.localhost:${PORTS.door}`;
export const FAKES = {
  meta: `http://127.0.0.1:${PORTS.meta}`, lms: `http://127.0.0.1:${PORTS.lms}`, odoo: `http://127.0.0.1:${PORTS.odoo}`,
} as const;
/** how the published shots name the center's host (lib/present.ts rewrites the door's host to it) */
export const PUBLIC_CENTER_HOST = 'alnour.ecms.tadreb.live';
export const PUBLIC_PLATFORM_HOST = 'ecms.tadreb.live';

/** local, fictitious accounts of the throw-away stack (never a real password) */
export const PLATFORM_OWNER = { email: 'admin@showcase.local', password: 'Showcase#Owner2026' } as const;
export const STAFF_PASSWORD = 'Alnour#Staff2026';

export const CENTER = {
  nameAr: 'مركز النور التعليمي',
  nameEn: 'Al-Nour Learning Center',
  address: { ar: '14 شارع مصدق، الدقي، الجيزة', en: '14 Mosadak St., Dokki, Giza' },
  /** the center's landline and its WhatsApp Business number (the fake Meta's default account: +20 10 0000 0001) */
  phone: '0233370001',
  whatsapp: '01000000001',
} as const;

/** The scenario's clock: the anchor day (the seed builds the data backward from it) at this time, Cairo. */
export const SCENE_TIME = env('SHOWCASE_TIME') ?? '10:30';

/** «التعلّم»'s world (scripts/showcase/learning.ts seedLearning). */
export interface LearningFacts {
  courses: Record<'physics' | 'math' | 'english', number>;
  units: Record<string, number>;
  lessons: Record<'current' | 'lecture' | 'ohm' | 'summary' | 'quickQuiz' | 'unitQuiz' | 'series' | 'lecture2' | 'limits', number>;
  quizzes: Record<'quick' | 'unit', number>;
  bankId: number;
  media: Record<'lecture' | 'lecture2' | 'summary', number>;
  /** learners by role (`learn.<view>`, `learn.clip`): their student id, code and PIN */
  learners: Record<string, { studentId: number; code: string; pin: string; name: string }>;
}

/** What the seed leaves for the capture specs. */
export interface SeedFacts {
  anchor: string;
  /** git HEAD the data was built with */
  commit: string;
  tenantId: number;
  users: Record<'owner' | 'secretary' | 'reception' | 'kiosk' | 'teacher', { id: number; login: string; password: string }>;
  subjects: Record<string, number>;
  /** the grades the center teaches: sec3, sec2, sec1, prep3 → id */
  grades: Record<string, number>;
  teachers: Record<string, number>;
  groups: Record<string, number>;
  /** today's sessions by group key */
  today: Record<string, number>;
  /** sessions the shots open by role: `covered` (math 12-A, an absence made up in 12-B), `guest` (that 12-B session) */
  sessions: Record<string, number>;
  /** a past session per group key (the last one with attendance) */
  lastSession: Record<string, number>;
  /** students the shots and clips act on, by role */
  students: Record<string, number>;
  /** all students: id → name */
  studentNames: Record<string, string>;
  exams: { id: number; groupKey: string; title: string }[];
  refundId: number;
  paymentIds: Record<string, number>;
  resultsTokens: Record<string, string>;
  receiptTokens: Record<string, string>;
  conversations: Record<string, number>;
  guardians: Record<string, string>;
  site: { pages: { id: number; kind: string; path: string }[]; courses: string[]; teachers: string[] };
  invoiceRef: string | null;
  /** Phase 10: the Fawry twin's order waiting at an outlet (cart payments) */
  fawryOrderRef?: string;
  /** Phase 10: «التعلّم» of the center (scripts/showcase/learning.ts) */
  learning?: LearningFacts;
  /**
   * «الكتب والمذكرات» (scripts/showcase/seed.ts, the books step): the items by key, the supplier, the goods receipt, the
   * open stock count, the orders the shots open (a free-copies-only hand-over, a paid sale, the ready and the waiting
   * pre-orders, the returned sale, the walk-in sale) and the students they belong to (`pos`: due both free handouts,
   * with the ready pre-order — the reception shots' student)
   */
  books?: {
    items: Record<string, number>;
    supplierId: number;
    receiptId: number;
    countId: number;
    orders: Record<'handover' | 'sale' | 'ready' | 'awaiting' | 'returned' | 'walkIn', number>;
    students: Record<'pos' | 'sale' | 'awaiting', number>;
  };
  /**
   * «الحسابات» (scripts/showcase/accounting.ts, the seed's accounting step): the accountant, the accounts the shots open
   * (treasuries, categories), today's two shifts (the secretary's closed one with its shortage, the reception desk's open
   * one), the expenses (posted, pending then approved, still pending, a dated rent), a desk income, the bank deposit, the
   * owner's manual journal and the desk's receipts in its shift
   */
  accounting?: {
    accountant: { id: number; login: string; password: string };
    accounts: Record<'main' | 'drawer1' | 'drawer2' | 'bank' | 'wallet' | 'ownerCurrent' | 'studentCredit' | 'studentsAr' | 'rentCategory' | 'suppliesCategory'
      | 'utilitiesCategory' | 'miscCategory' | 'hallRent' | 'copies', number>;
    shifts: Record<'closed' | 'open', number>;
    expenses: Record<'posted' | 'approved' | 'pending' | 'rent', number>;
    incomeId: number;
    transferId: number;
    journalId: number;
    receiptIds: number[];
    closedVariance: number;
    /** ACC-2 (scripts/showcase/accounting.ts seedVendors): the vendors, their bills and payments, the shift that paid one */
    vendors: {
      ids: Record<'books' | 'office' | 'workshop' | 'decor' | 'printer' | 'internet', number>;
      bills: Record<'receipt' | 'credit' | 'credit2' | 'overdue' | 'decor', number>;
      payments: Record<'shift' | 'owner' | 'advance', number>;
      unbilledReceipt: number;
      shift: number;
      equipment: number;
      openingDate: string;
      lockDate: string;
    };
  };
  /**
   * the seed's run (real time) and when each of its steps began: lib/present.ts gives step i the anchor's morning from
   * 08:40 + 6 i minutes on, so the times shown depend on the step, not on how long the run took
   */
  clock: { start: string; end: string; steps: string[] };
}

export function readFacts(): SeedFacts {
  try {
    return JSON.parse(readFileSync(resolve(OUT, 'seed.json'), 'utf8')) as SeedFacts;
  } catch {
    throw new Error('no .tmp/showcase/seed.json: run the seed first (npx tsx scripts/showcase/seed.ts, docs/SHOWCASE.md)');
  }
}

/** mulberry32: a tiny seeded generator (seed 7 for the showcase), so the same anchor always builds the same data */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
