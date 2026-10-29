/**
 * «شجرة الحسابات» and «إعدادات الحسابات» (docs/ACCOUNTING.md §2, §5): the chart with balances, adding / editing / archiving
 * the center's own accounts (a `system_key` account is renamed only: never deleted, moved or retyped), the options of the
 * cash forms, and the settings (require a shift, the expense limit, the method → treasury map).
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, ACC_LIMITS, DEBIT_NORMAL, PAYMENT_METHODS, round2,
  type AccAccountDto, type AccAccountInput, type AccOption, type AccOptions, type AccSettings, type AccSettingsUpdate, type AccType, type Lang,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { isUniqueViolation, one, rows, toIso } from '../modules/billing/sql.js';
import type { AccActor } from './shifts.js';
import { spentToday } from './cash-docs.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

type Row = Omit<AccAccountDto, 'balance'> & { balance: number };

/** GET API.acc.accounts: the whole chart in code order; balances only for acc:read (`withBalances`). */
export async function listAccounts(conn: TenantConn, withBalances: boolean): Promise<AccAccountDto[]> {
  const r = await rows<Row>(conn, sql`
    select a.id, a.code, a.name_ar as "nameAr", a.name_en as "nameEn", a.type, a.parent_id as "parentId", a.is_group as "isGroup",
      a.system_key as "systemKey", a.treasury_kind as "treasuryKind", a.category, a.pos_visible as "posVisible", a.active,
      ${withBalances ? sql`coalesce(b.dr, 0)::float8` : sql`0`} as balance
    from acc_accounts a
    ${withBalances ? sql`left join (select account_id, sum(debit - credit) as dr from acc_lines group by account_id) b on b.account_id = a.id` : sql``}
    order by a.code`);
  // a heading's balance is its sub-accounts' (the tree's totals), each in its type's normal side
  const own = new Map(r.map((a) => [a.id, a.balance]));
  const kids = new Map<number, number[]>();
  for (const a of r) if (a.parentId) kids.set(a.parentId, [...(kids.get(a.parentId) ?? []), a.id]);
  const total = (id: number): number => round2((own.get(id) ?? 0) + (kids.get(id) ?? []).reduce((s, k) => s + total(k), 0));
  return r.map((a) => ({
    ...a, balance: withBalances ? round2((DEBIT_NORMAL.has(a.type as AccType) ? 1 : -1) * total(a.id)) : null,
  }));
}

async function loadAccount(conn: TenantConn, id: number) {
  const a = await one<{ id: number; code: string; type: AccType; parentId: number | null; isGroup: boolean; systemKey: string | null; treasuryKind: string | null; category: string | null }>(conn, sql`
    select id, code, type, parent_id as "parentId", is_group as "isGroup", system_key as "systemKey", treasury_kind as "treasuryKind", category
    from acc_accounts where id = ${id} for update`);
  if (!a) throw err('acc_account_not_found');
  return a;
}

function checkKinds(type: AccType, isGroup: boolean, treasuryKind: string | null | undefined, category: string | null | undefined): void {
  if (treasuryKind && (type !== 'asset' || isGroup)) throw err('acc_parent_invalid');
  if (category === 'expense' && (type !== 'expense' || isGroup)) throw err('acc_parent_invalid');
  if (category === 'income' && (type !== 'revenue' || isGroup)) throw err('acc_parent_invalid');
}

/** POST API.acc.accounts (acc:journal): a sub-account under a heading; it takes its parent's type. */
export async function createAccount(tx: TenantConn, req: AccAccountInput, actor: AccActor): Promise<AccAccountDto> {
  const parent = await loadAccount(tx, req.parentId);
  if (!parent.isGroup) throw err('acc_parent_invalid');
  const code = req.code.trim();
  if (!/^[0-9]{1,12}$/.test(code) || code.length > ACC_LIMITS.codeMax) throw err('acc_parent_invalid', { code });
  checkKinds(parent.type, !!req.isGroup, req.treasuryKind, req.category);
  let id: number;
  try {
    id = (await one<{ id: number }>(tx, sql`
      insert into acc_accounts (code, name_ar, name_en, type, parent_id, is_group, treasury_kind, category, pos_visible, created_by, updated_by)
      values (${code}, ${req.nameAr.trim()}, ${req.nameEn?.trim() || null}, ${parent.type}, ${parent.id}, ${!!req.isGroup},
        ${req.treasuryKind ?? null}, ${req.category ?? null}, ${!!req.posVisible && !!req.category}, ${actor.userId}, ${actor.userId})
      returning id`))!.id;
  } catch (e) {
    if (isUniqueViolation(e)) throw err('acc_code_taken', { code });
    throw e;
  }
  await audit(tx, { userId: actor.userId, model: 'acc-account', recordId: id, action: 'create', ip: actor.ip, changes: { ...req } });
  return (await listAccounts(tx, false)).find((a) => a.id === id)!;
}

/** PATCH API.acc.account(id) (acc:journal): names always; code / parent / kinds only on the center's own accounts. */
export async function updateAccount(tx: TenantConn, id: number, req: Partial<AccAccountInput>, actor: AccActor): Promise<AccAccountDto> {
  const a = await loadAccount(tx, id);
  const sys = !!a.systemKey;
  if (sys && (req.code !== undefined && req.code.trim() !== a.code || req.parentId !== undefined && req.parentId !== a.parentId
    || req.isGroup !== undefined && req.isGroup !== a.isGroup || req.treasuryKind !== undefined && (req.treasuryKind ?? null) !== a.treasuryKind
    || req.category !== undefined && (req.category ?? null) !== a.category)) {
    throw err('acc_account_system');
  }
  let type = a.type;
  if (req.parentId !== undefined && req.parentId !== a.parentId) {
    const p = await loadAccount(tx, req.parentId);
    if (!p.isGroup || p.id === id) throw err('acc_parent_invalid');
    type = p.type;
    if (type !== a.type && (await one(tx, sql`select 1 from acc_lines where account_id = ${id} limit 1`))) throw err('acc_account_used');
  }
  const isGroup = req.isGroup ?? a.isGroup;
  if (isGroup !== a.isGroup && (await one(tx, sql`select 1 from acc_lines where account_id = ${id} limit 1`))) throw err('acc_account_used');
  if (!isGroup && a.isGroup && (await one(tx, sql`select 1 from acc_accounts where parent_id = ${id} limit 1`))) throw err('acc_account_used');
  const treasuryKind = req.treasuryKind !== undefined ? req.treasuryKind : a.treasuryKind;
  const category = req.category !== undefined ? req.category : a.category;
  if (treasuryKind !== a.treasuryKind || type !== a.type || isGroup !== a.isGroup) await assertNotInMethodMap(tx, id);
  checkKinds(type, isGroup, treasuryKind, category);
  try {
    await tx.execute(sql`
      update acc_accounts set
        code = ${req.code?.trim() ?? a.code}, name_ar = coalesce(${req.nameAr?.trim() || null}, name_ar),
        name_en = ${req.nameEn !== undefined ? (req.nameEn?.trim() || null) : sql`name_en`}, type = ${type},
        parent_id = ${req.parentId ?? a.parentId}, is_group = ${isGroup}, treasury_kind = ${treasuryKind ?? null}, category = ${category ?? null},
        pos_visible = ${req.posVisible !== undefined ? !!req.posVisible && !!category : sql`pos_visible and ${category ?? null}::text is not null`},
        updated_at = now(), updated_by = ${actor.userId}
      where id = ${id}`);
  } catch (e) {
    if (isUniqueViolation(e)) throw err('acc_code_taken');
    throw e;
  }
  await audit(tx, { userId: actor.userId, model: 'acc-account', recordId: id, action: 'update', ip: actor.ip, changes: { ...req } });
  return (await listAccounts(tx, false)).find((x) => x.id === id)!;
}

/** POST API.acc.archiveAccount(id) {active} (acc:journal): system accounts stay active. */
export async function archiveAccount(tx: TenantConn, id: number, active: boolean, actor: AccActor): Promise<AccAccountDto> {
  const a = await loadAccount(tx, id);
  if (a.systemKey && !active) throw err('acc_account_system');
  if (!active) await assertNotInMethodMap(tx, id);
  await tx.execute(sql`update acc_accounts set active = ${active}, updated_at = now(), updated_by = ${actor.userId} where id = ${id}`);
  await audit(tx, { userId: actor.userId, model: 'acc-account', recordId: id, action: active ? 'restore' : 'archive', ip: actor.ip });
  return (await listAccounts(tx, false)).find((x) => x.id === id)!;
}

/** DELETE API.acc.account(id) (acc:journal): only the center's own, unused accounts. */
export async function deleteAccount(tx: TenantConn, id: number, actor: AccActor): Promise<void> {
  const a = await loadAccount(tx, id);
  if (a.systemKey) throw err('acc_account_system');
  await assertNotInMethodMap(tx, id);
  const used = await one(tx, sql`
    select 1 where exists (select 1 from acc_lines where account_id = ${id}) or exists (select 1 from acc_accounts where parent_id = ${id})
      or exists (select 1 from acc_expenses where category_id = ${id} or treasury_id = ${id}) or exists (select 1 from acc_other_income where category_id = ${id} or treasury_id = ${id})
      or exists (select 1 from acc_cash_transfers where from_id = ${id} or to_id = ${id}) or exists (select 1 from cash_sessions where drawer_id = ${id})
      or exists (select 1 from inv_receipts where paid_account_id = ${id})`);
  if (used) throw err('acc_account_used');
  await tx.execute(sql`delete from acc_accounts where id = ${id}`);
  await audit(tx, { userId: actor.userId, model: 'acc-account', recordId: id, action: 'delete', ip: actor.ip, changes: { code: a.code } });
}

/** GET API.acc.options: what the cash forms offer (active accounts only). */
/**
 * GET API.acc.options: the pickers, plus the asking user's day: `spentToday` toward «حد المصروفات اليومي لكل كاشير»
 * (0 for an approver: no limit) and whether they approve (the reception's «جاري المالك» side).
 */
export async function accOptions(conn: TenantConn, lang: Lang, me: { userId: number; canApprove: boolean }): Promise<AccOptions> {
  void lang;
  const r = await rows<{ id: number; code: string; nameAr: string; nameEn: string | null; treasuryKind: AccOption['treasuryKind']; category: string | null; posVisible: boolean; systemKey: string | null }>(conn, sql`
    select id, code, name_ar as "nameAr", name_en as "nameEn", treasury_kind as "treasuryKind", category, pos_visible as "posVisible", system_key as "systemKey"
    from acc_accounts where active and not is_group and (treasury_kind is not null or category is not null or system_key = 'owner_current')
    order by code`);
  const s = await one<{ limit: number; requireShift: boolean; live: boolean }>(conn, sql`select expense_limit::float8 as limit, require_shift as "requireShift", live from acc_settings where id = 1`);
  const opt = (a: (typeof r)[number]): AccOption => ({ id: a.id, code: a.code, name: { ar: a.nameAr, en: a.nameEn ?? a.nameAr }, treasuryKind: a.treasuryKind ?? null });
  return {
    treasuries: r.filter((a) => a.treasuryKind).map(opt),
    drawers: r.filter((a) => a.treasuryKind === 'drawer').map(opt),
    expenseCategories: r.filter((a) => a.category === 'expense').map((a) => ({ ...opt(a), pos: a.posVisible })),
    incomeCategories: r.filter((a) => a.category === 'income').map((a) => ({ ...opt(a), pos: a.posVisible })),
    ownerAccountId: r.find((a) => a.systemKey === 'owner_current')?.id ?? null,
    mainTreasuryId: r.find((a) => a.systemKey === 'cash_main')?.id ?? null,
    expenseLimit: s?.limit ?? 0,
    requireShift: s?.requireShift ?? false,
    live: s?.live ?? false,
    spentToday: me.canApprove ? 0 : await spentToday(conn, me.userId),
    canApprove: me.canApprove,
  };
}

/** GET API.acc.settings. */
export async function loadSettings(conn: TenantConn): Promise<AccSettings> {
  const s = await one<Omit<AccSettings, 'stage' | 'backfilledAt' | 'wentLiveAt'> & { backfilledAt: Date | null; wentLiveAt: Date | null }>(conn, sql`
    select require_shift as "requireShift", expense_limit::float8 as "expenseLimit", method_accounts as "methodAccounts", lock_date as "lockDate",
      live, backfill, backfilled_at as "backfilledAt", went_live_at as "wentLiveAt", reconcile as "lastReconcile" from acc_settings where id = 1`);
  if (!s) {
    return {
      stage: 'live', backfilledAt: null, wentLiveAt: null, lastReconcile: null, requireShift: false, expenseLimit: ACC_LIMITS.defaultExpenseLimit,
      methodAccounts: {}, lockDate: null, live: true, backfill: null,
    };
  }
  return {
    ...s, stage: s.live ? 'live' : s.backfilledAt ? 'opening' : 'history',
    backfilledAt: s.backfilledAt ? toIso(s.backfilledAt) : null, wentLiveAt: s.wentLiveAt ? toIso(s.wentLiveAt) : null,
  };
}

/** The payment methods whose money goes to this account (the method map): it is never deleted, archived or retyped. */
async function methodsUsing(conn: TenantConn, id: number): Promise<string[]> {
  const s = await one<{ map: Record<string, number> }>(conn, sql`select method_accounts as map from acc_settings where id = 1`);
  return Object.entries(s?.map ?? {}).filter(([, a]) => a === id).map(([m]) => m);
}
async function assertNotInMethodMap(conn: TenantConn, id: number): Promise<void> {
  const methods = await methodsUsing(conn, id);
  if (methods.length) throw err('acc_method_account', { methods });
}

/** PUT API.acc.settings (acc:journal | settings:center). */
export async function saveSettings(tx: TenantConn, req: AccSettingsUpdate, actor: AccActor): Promise<AccSettings> {
  const before = await loadSettings(tx);
  if (req.methodAccounts) {
    const known = new Set(PAYMENT_METHODS.map((m) => m.value as string));
    for (const [m, id] of Object.entries(req.methodAccounts)) {
      if (!known.has(m)) throw err('acc_not_treasury', { method: m });
      const a = await one<{ kind: string | null; active: boolean }>(tx, sql`select treasury_kind as kind, active from acc_accounts where id = ${id}`);
      if (!a?.kind) throw err('acc_not_treasury', { method: m, accountId: id });
      if (!a.active) throw err('acc_account_inactive', { accountId: id });
    }
  }
  if (req.expenseLimit !== undefined && !(round2(req.expenseLimit) >= 0)) throw err('acc_amount_positive');
  await tx.execute(sql`
    update acc_settings set
      require_shift = ${req.requireShift ?? before.requireShift},
      expense_limit = ${req.expenseLimit !== undefined ? round2(req.expenseLimit) : before.expenseLimit},
      method_accounts = ${JSON.stringify(req.methodAccounts ? { ...before.methodAccounts, ...req.methodAccounts } : before.methodAccounts)}::jsonb,
      updated_at = now(), updated_by = ${actor.userId}
    where id = 1`);
  await audit(tx, { userId: actor.userId, model: 'acc-settings', recordId: 1, action: 'update', ip: actor.ip, changes: { ...req } });
  return loadSettings(tx);
}
