/**
 * «الحسابات» of the showcase center (docs/ACCOUNTING.md; help 40–45), through the real API as the center would, on top of
 * the seed's eight weeks of history. «مركز النور التعليمي» plays a center that had its history before accounting
 * started: held «before accounting» from its provisioning (holdAccounting), its history is posted on its real dates by
 * the backfill and the owner does the go-live «بدء الحسابات» (goLive); then this step adds what the staff would have
 * recorded — all of it FICTITIOUS:
 *  - an accountant «المحاسب» (the approvals), a second reception drawer «صندوق الاستقبال 2», two income categories the
 *    center added («إيجار القاعات», «تصوير مستندات»), the reconciliation run once (stored, as the daily pass would);
 *  - the back office, last month and this one, dated: rent (from the bank), salaries and teachers' pay, utilities,
 *    marketing, supplies, maintenance; a hall rental (other income, into the bank); a deposit of cash into the bank; the
 *    owner's withdrawal as a manual journal «مسحوبات المالك»;
 *  - today at the reception: the secretary's morning shift on drawer 2 (float, «إيداع نقدية», cash receipts, a «بيع
 *    سريع», «تصوير مستندات», a supplies expense, «سحب نقدية»), CLOSED with a 10 EGP shortage and its reason, the rest
 *    handed to the main treasury; the reception desk's shift on «صندوق الاستقبال», OPEN (the POS shots' shift): float,
 *    «إيداع نقدية», receipts (cash and Vodafone Cash), «تصوير مستندات», a 150 expense (posted), a 900 one over the daily
 *    limit (pending, then approved by the accountant) and a 220 one still waiting for approval.
 * Dates are built backward from the anchor (the seed's «today»); every name, phone and amount is made up.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  ACC_STATION_HEADER, ACC_STATION_POS, API, addDays, and, reconcileBlocksGoLive,
  type AccAccountDto, type AccGoLiveState, type AccOptions, type CashDocResponse, type CollectPaymentResponse, type CheckoutResponse, type ShiftDto,
  type ShiftReport,
} from '@ecms/shared';
import { Api } from '../../e2e/helpers/door.js';
import { CENTER_URL, PLATFORM_DB, ROOT, STAFF_PASSWORD, type SeedFacts } from '../../e2e/showcase/lib/world.js';

export type AccountingFacts = NonNullable<SeedFacts['accounting']>;

/* ------------------------------------------------------------------ SQL on the stack's own databases (setup only) */

function sqlOn(database: string, q: string): string {
  if (!/^ecms_[a-z0-9_]+$/.test(database) || database === 'ecms_platform') throw new Error(`refusing to touch database ${database}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', database],
    { input: q, encoding: 'utf8', timeout: 60_000 }).trim();
}
function tenantDb(tenantId: number): string {
  const db = sqlOn(PLATFORM_DB, `select db_name from tenants where id = ${Number(tenantId)};`);
  if (!/^ecms_t_[a-z0-9_]+$/.test(db)) throw new Error(`a center database name, not «${db}»`);
  return db;
}

/**
 * Right after the center is provisioned: «before accounting», as every center that already had a history when
 * accounting shipped (migration 0025's `live = false`): the seed's history then waits in the queue, and the accounting
 * step posts it on its real dates with the backfill, then goes live (docs/ACCOUNTING.md §10, §10.1).
 */
export function holdAccounting(tenantId: number): void {
  sqlOn(tenantDb(tenantId), `update acc_settings set live = false, backfilled_at = null, went_live_at = null, backfill_cursor = '{}'::jsonb where id = 1;`);
}

/**
 * The history (backfill CLI, as the operator runs it) and the go-live step «بدء الحسابات» (the owner's API call): the
 * seed made its eight weeks in one run, so first every charge is dated as created on its due date (it would otherwise be
 * today's revenue: a charge is recognised on the later of its due date and its creation, §4), then the backfill posts
 * charges, receipts, refunds, walk-ins and stock on their own dates (stage `opening`), then the owner enters the real
 * balances: the main treasury holds 3,000 less than the books (cash the owner took before accounting started, never
 * recorded) — the difference goes to «جاري المالك»; the bank, the e-wallet and the drawer match their books.
 */
async function goLive(api: Api, tenantId: number): Promise<void> {
  const db = tenantDb(tenantId);
  sqlOn(db, `update installments set created_at = (due_date::timestamp + time '08:30') at time zone 'Africa/Cairo'
    where (created_at at time zone 'Africa/Cairo')::date > due_date;`);
  const out = execFileSync(process.execPath, [`--env-file=${resolve(ROOT, '.tmp/showcase/stack/api.env')}`, resolve(ROOT, 'apps/api/dist/cli/acc-backfill.js'), '--db', db, '--apply'],
    { cwd: resolve(ROOT, 'apps/api'), encoding: 'utf8', timeout: 600_000 });
  console.log(`  backfill: ${out.trim().split('\n').slice(-3).join(' | ')}`);
  const state = await api.get<AccGoLiveState>(API.acc.goLive);
  if (state.stage !== 'opening') throw new Error(`the backfill left the center in stage ${state.stage}`);
  const balances = state.treasuries.map((t) => ({ accountId: t.id, amount: t.kind === 'cash' ? Math.max(0, t.ledger - 3000) : t.ledger }));
  await api.post(API.acc.goLive, {
    balances, cashStopped: true, ...(reconcileBlocksGoLive(state.lastReconcile) ? { acknowledgeMismatch: true } : {}),
    note: 'عُدّت الخزينة الرئيسية والصندوق، وأُخذ رصيد البنك والمحفظة من كشف الحساب',
  });
}

/** The accountant «المحاسب» (a fictitious member of staff; 0100000xxxx). */
const ACCOUNTANT = { name: 'سامح فوزي', phone: '01000000016' } as const;

export interface AccountingInput {
  api: Api;
  tenantId: number;
  /** the reception desk's account («استقبال الدور الأرضي», role secretary) */
  desk: Api;
  secretaryLogin: string;
  anchor: string;
  /** students with something open this month: the shifts' receipts (third secondary first) */
  payers: number[];
  /** «الكتب والمذكرات»: the items by key (the morning shift's «بيع سريع») */
  bookItems: Record<string, number>;
}

const POS = { [ACC_STATION_HEADER]: ACC_STATION_POS };

export async function seedAccounting(x: AccountingInput): Promise<AccountingFacts> {
  const { api, desk, anchor } = x;
  await goLive(api, x.tenantId);
  let n = 0;
  const key = () => ({ 'Idempotency-Key': `showcase-acc-${++n}` });
  const month = `${anchor.slice(0, 7)}-01`;
  const prev = `${addDays(month, -1).slice(0, 7)}-01`;
  const dayOf = (m: string, d: number) => `${m.slice(0, 8)}${String(d).padStart(2, '0')}`;
  /** a day of this month, never after the anchor (an early anchor in the month keeps every date on or before it) */
  const thisMonth = (d: number) => { const v = dayOf(month, d); return v > anchor ? anchor : v; };

  /* ---------------- the accountant, the chart's additions */
  const roles = Object.fromEntries((await api.search<{ key: string }>('role', { fields: ['key'], limit: 50 })).records.map((r) => [r.key, r.id]));
  if (!roles['accountant']) throw new Error('no «accountant» role in the center');
  const accountantUser = await api.post<{ id: number; login: string }>('/api/users', {
    name: ACCOUNTANT.name, phone: ACCOUNTANT.phone, password: STAFF_PASSWORD, roleIds: [roles['accountant']],
  });
  const accountant = await Api.login(CENTER_URL, accountantUser.login, STAFF_PASSWORD);
  const accounts = async () => api.get<AccAccountDto[]>(API.acc.accounts);
  let chart = await accounts();
  const sys = (k: string) => {
    const a = chart.find((c) => c.systemKey === k);
    if (!a) throw new Error(`no system account ${k}`);
    return a;
  };
  const addAccount = (body: Record<string, unknown>) => api.post<AccAccountDto>(API.acc.accounts, body);
  const drawer2 = await addAccount({ code: '110202', nameAr: 'صندوق الاستقبال 2', nameEn: 'Reception drawer 2', parentId: sys('drawers').id, treasuryKind: 'drawer' });
  const hallRent = await addAccount({ code: '410502', nameAr: 'إيجار القاعات', nameEn: 'Hall rental', parentId: sys('misc_income').id, category: 'income', posVisible: true });
  const copies = await addAccount({ code: '410503', nameAr: 'تصوير مستندات', nameEn: 'Photocopying', parentId: sys('misc_income').id, category: 'income', posVisible: true });
  chart = await accounts();
  const code = (c: string) => {
    const a = chart.find((x) => x.code === c);
    if (!a) throw new Error(`no account ${c}`);
    return a.id;
  };
  const main = sys('cash_main').id;
  const drawer1 = sys('drawer_main').id;
  const bank = sys('bank_main').id;
  const wallet = sys('wallet_main').id;
  const cat = {
    teachers: code('5201'), salaries: code('5202'), rent: code('5203'), utilities: code('5204'), marketing: code('5205'),
    supplies: code('5206'), maintenance: code('5207'), misc: code('5208'),
  };

  /* ---------------- the back office: last month and this one (the owner records, dated; an approver has no limit) */
  const expense = async (who: Api, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    who.json<CashDocResponse>('POST', API.acc.expenses, body, { ...key(), ...headers });
  const income = async (who: Api, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    who.json<CashDocResponse>('POST', API.acc.income, body, { ...key(), ...headers });
  const transfer = async (who: Api, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    who.json<CashDocResponse>('POST', API.acc.transfers, body, { ...key(), ...headers });

  const back: [string, number, number, number, string, string][] = [
    // [month, day, category, amount, payee, note]; the rent leaves the bank, the rest the main treasury
    [prev, 4, cat.rent, 6000, 'أ. سمير حلمي (مالك العقار)', 'إيجار شهر سبتمبر'],
    [prev, 6, cat.marketing, 1800, 'مطبعة الفجر', 'منشورات وإعلانات بداية العام الدراسي'],
    [prev, 9, cat.supplies, 650, 'مكتبة الطالب', 'أقلام سبورة وورق تصوير وأحبار'],
    [prev, 20, cat.utilities, 1250, 'شركة الكهرباء والإنترنت', 'فواتير سبتمبر'],
    [prev, 30, cat.salaries, 4500, 'موظفو الاستقبال', 'رواتب سبتمبر'],
    [prev, 30, cat.teachers, 9000, 'مدرسو المركز', 'أجور المدرسين عن سبتمبر'],
    [month, 4, cat.rent, 6000, 'أ. سمير حلمي (مالك العقار)', 'إيجار شهر أكتوبر'],
    [month, 10, cat.marketing, 1200, 'صفحة المركز على فيسبوك', 'إعلانات المراجعة النهائية'],
    [month, 12, cat.supplies, 480, 'مكتبة الطالب', 'ورق تصوير وملفات'],
    [month, 15, cat.maintenance, 350, 'ورشة التبريد', 'صيانة جهاز التكييف في القاعة 1'],
    [month, 20, cat.utilities, 1380, 'شركة الكهرباء والإنترنت', 'فواتير أكتوبر'],
  ];
  const posted: number[] = [];
  for (const [m, d, categoryId, amount, payee, note] of back) {
    const date = m === month ? thisMonth(d) : dayOf(m, d);
    const r = await expense(api, { categoryId, amount, date, treasuryId: categoryId === cat.rent ? bank : main, payee, note });
    posted.push(r.id);
  }
  // other income: a hall rented for a weekend workshop, paid into the bank (last month and this one)
  await income(api, { categoryId: hallRent.id, amount: 1200, date: dayOf(prev, 13), treasuryId: bank, payer: 'جمعية رواد التنمية', note: 'تأجير القاعة 3 لورشة تدريب' });
  await income(api, { categoryId: hallRent.id, amount: 1200, date: thisMonth(17), treasuryId: bank, payer: 'جمعية رواد التنمية', note: 'تأجير القاعة 3 لورشة تدريب' });
  // the cash of the first weeks deposited in the bank, the wallet's money moved there too
  const deposit = await transfer(api, { kind: 'transfer', amount: 15000, fromId: main, toId: bank, date: thisMonth(2), note: 'إيداع نقدية الخزينة في البنك' });
  await transfer(api, { kind: 'transfer', amount: 2000, fromId: wallet, toId: bank, date: thisMonth(18), note: 'تحويل رصيد المحفظة إلى الحساب البنكي' });
  // the owner's withdrawal: a manual journal (Dr «جاري المالك» / Cr «الخزينة الرئيسية»)
  const journal = await api.json<{ id: number }>('POST', API.acc.journals, {
    date: thisMonth(25), memo: 'مسحوبات المالك',
    lines: [{ accountId: sys('owner_current').id, debit: 5000, memo: 'مسحوبات المالك نقدًا' }, { accountId: main, credit: 5000 }],
  }, key());

  /* ---------------- today at the reception: the secretary's morning shift (closed with a shortage) */
  const secretary = await Api.login(CENTER_URL, x.secretaryLogin, STAFF_PASSWORD);
  const openShift = async (who: Api, drawerId: number) => {
    const cur = await who.json<{ drawers: { id: number; balance: number | null }[] }>('GET', API.acc.currentShift, undefined, POS);
    const float = cur.drawers.find((d) => d.id === drawerId)?.balance ?? 0;
    return who.json<ShiftDto>('POST', API.acc.openShift, { drawerId, openingFloat: float }, POS);
  };
  const collect = (who: Api, studentId: number, amount: number, method = 'cash') =>
    who.json<CollectPaymentResponse>('POST', API.billing.collect, { studentId, amount, method }, { ...key(), ...POS });
  /** a payer's open residual this month (what the desk would collect) */
  const residual = async (studentId: number) => {
    const open = await api.search<{ residual: number; dueDate: string }>('installment', {
      domain: and(['studentId', '=', studentId], ['residual', '>', 0]), fields: ['residual', 'dueDate'], limit: 50,
    });
    return open.records.filter((r) => r.dueDate <= anchor).reduce((a, r) => a + Number(r.residual), 0);
  };
  const payers = [...x.payers];
  const nextPayer = async (): Promise<{ id: number; amount: number }> => {
    while (payers.length) {
      const id = payers.shift()!;
      const amount = await residual(id);
      if (amount > 0) return { id, amount };
    }
    throw new Error('the accounting step ran out of students with something due');
  };

  const morning = await openShift(secretary, drawer2.id);
  await transfer(secretary, { kind: 'in', amount: 500, fromId: main, note: 'فكة لبداية اليوم' }, POS);
  for (let i = 0; i < 3; i++) {
    const p = await nextPayer();
    await collect(secretary, p.id, p.amount);
  }
  // a «بيع سريع» paid in cash at the desk (a visiting parent): it counts in the shift
  await secretary.json<CheckoutResponse>('POST', API.inventory.checkout, {
    walkIn: { name: 'هاني رمضان', phone: '01000003004' }, lines: [{ itemId: x.bookItems['workbook'], qty: 1, free: false }], method: 'cash', expectedTotal: 25,
  }, { ...key(), ...POS });
  await income(secretary, { categoryId: copies.id, amount: 30, payer: 'ولي أمر', note: 'تصوير أوراق التقديم' }, POS);
  await expense(secretary, { categoryId: cat.supplies, amount: 120, payee: 'مكتبة الطالب', note: 'أقلام سبورة' }, POS);
  await transfer(secretary, { kind: 'out', amount: 1000, toId: main, note: 'تسليم جزء من التحصيل للخزينة' }, POS);
  const before = await secretary.json<ShiftReport>('GET', API.acc.shiftReport(morning.id), undefined, POS);
  const expected = before.cash.expected;
  const counted = expected - 10;
  const closed = await secretary.json<ShiftReport>('POST', API.acc.closeShift(morning.id), {
    counted, varianceReason: 'فرق في الفكة', handover: Math.max(0, counted - 300),
  }, POS);

  /* ---------------- the reception desk's shift: open (the POS shots' shift) */
  const deskShift = await openShift(desk, drawer1);
  await transfer(desk, { kind: 'in', amount: 300, fromId: main, note: 'فكة من الخزينة الرئيسية' }, POS);
  const receipts: number[] = [];
  for (const method of ['cash', 'cash', 'vodafone_cash', 'cash']) {
    const p = await nextPayer();
    receipts.push((await collect(desk, p.id, p.amount, method)).paymentId);
  }
  const copiesIncome = await income(desk, { categoryId: copies.id, amount: 45, payer: 'طالب', note: 'تصوير مذكرات' }, POS);
  const smallExpense = await expense(desk, { categoryId: cat.maintenance, amount: 150, payee: 'ورشة النجارة', note: 'إصلاح قفل باب القاعة 2' }, POS);
  // 150 + 900 > the 1,000 daily limit: pending, its cash out of the drawer as the desk's advance; the accountant approves it
  const approved = await expense(desk, { categoryId: cat.supplies, amount: 900, payee: 'شركة الأمل لمستلزمات المكاتب', note: 'طابعة إيصالات حرارية احتياطية' }, POS);
  if (approved.state !== 'pending') throw new Error(`the 900 expense should wait for approval, it is ${approved.state}`);
  await accountant.post(API.acc.approveExpense(approved.id), {});
  // still waiting: the day's total is past the limit
  const pending = await expense(desk, { categoryId: cat.misc, amount: 220, payee: 'كافتيريا النور', note: 'ضيافة اجتماع أولياء الأمور' }, POS);
  if (pending.state !== 'pending') throw new Error(`the 220 expense should wait for approval, it is ${pending.state}`);

  // the reconciliation, run once and stored (the daily pass does it every night)
  await accountant.post(API.acc.reconcile, {});

  const options = await desk.json<AccOptions>('GET', API.acc.options, undefined, POS);
  const deskNow = await desk.json<ShiftReport>('GET', API.acc.shiftReport(deskShift.id), undefined, POS);
  console.log(`  ${back.length} back-office expenses, the morning shift ${morning.shiftNo} closed (expected ${expected}, counted ${counted}), ` +
    `the desk's ${deskShift.shiftNo} open (expected ${deskNow.cash.expected}, spent today ${options.spentToday}), journal #${journal.id}`);
  await secretary.dispose();
  await accountant.dispose();
  return {
    accountant: { id: accountantUser.id, login: accountantUser.login, password: STAFF_PASSWORD },
    accounts: {
      main, drawer1, drawer2: drawer2.id, bank, wallet, ownerCurrent: sys('owner_current').id, studentCredit: sys('student_credit').id,
      studentsAr: sys('students_ar').id, rentCategory: cat.rent, suppliesCategory: cat.supplies, utilitiesCategory: cat.utilities,
      miscCategory: cat.misc, hallRent: hallRent.id, copies: copies.id,
    },
    shifts: { closed: morning.id, open: deskShift.id },
    expenses: { posted: smallExpense.id, approved: approved.id, pending: pending.id, rent: posted[back.length - 5]! },
    incomeId: copiesIncome.id,
    transferId: deposit.id,
    journalId: journal.id,
    receiptIds: receipts,
    closedVariance: closed.shift.variance ?? 0,
  };
}
