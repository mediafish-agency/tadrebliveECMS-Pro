/**
 * «الحسابات» (API.acc.*, accounting.ts; docs/ACCOUNTING.md). Never for a teacher-limited user, whatever the roles grant
 * (every check goes through the canAcc* helpers):
 *   GET  settings                                 acc:read | acc:journal | settings:center;  PUT: acc:journal | settings:center
 *   GET  options                                  any cash permission or acc:read (the forms' treasuries and categories)
 *   GET  accounts (+ balances with acc:read)      acc:read | acc:journal;  POST / PATCH / DELETE / archive: acc:journal
 *   GET  shifts/current · POST shifts             cash:shift;  POST shifts/:id/close: its cashier or acc:journal
 *   GET  shifts/:id/report                        its cashier or acc:read
 *   POST expenses · income · transfers            expense:create · income:create · cash:shift (in / out) | cash:transfer
 *   POST expense/:id/approve                      expense:approve;  POST :kind/:id/void: expense:approve · acc:journal · cash:transfer
 *   GET  :kind/:id/voucher                        its recorder, acc:read or expense:approve
 *   POST attachments · GET attachments/:id        expense:create · expense:read | acc:read
 *   GET  entries/:id, reports/:kind, dashboard    acc:read;  POST journals, journals/:id/reverse: acc:journal
 * The document writes need an Idempotency-Key header (400 idempotency_key_required).
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, ForbiddenException, Get, Headers, HttpCode, Param,
  ParseIntPipe, PayloadTooLargeException, Patch, Post, Put, Query, Res, StreamableFile, UploadedFile, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import multer from 'multer';
import type { z } from 'zod';
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, ACC_LIMITS, canApproveExpense, canCreateExpense, canCreateIncome, canPostJournal, canReadAccounts, canSeeAccounting, canTransferCash, canUseCashPanel,
  cairoToday, canUseShift, isTeacherLimited, userCan,
  type AccAccountDto, type AccDashboard, type AccEntryDto, type AccOptions, type AccReportKind, type AccSettings, type CashDocKind, type CashDocResponse,
  type AccGoLiveState, type AccReconciliation, type CashVoucherData, type CurrentShift, type ShiftDto, type ShiftReport,
} from '@ecms/shared';
import { Can } from '../auth/decorators.js';
import { tableError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { ctx, currentUser, runInTx, tdb } from '../core/tenancy/tenant-context.js';
import { attachmentDisposition, XLSX_MIME } from '../import-export/xlsx/styles.js';
import { actor } from '../modules/billing/access.js';
import { one } from '../modules/billing/sql.js';
import {
  AccountPatchSchema, AccountSchema, ArchiveSchema, ExpenseSchema, GoLiveSchema, IncomeSchema, JournalSchema, KeySchema, ReasonSchema, ReportKindSchema,
  ReportQuerySchema, SettingsSchema, ShiftCloseSchema, ShiftOpenSchema, TransferSchema, VoidSchema,
} from './accounting.schemas.js';
import { accOptions, archiveAccount, createAccount, deleteAccount, listAccounts, loadSettings, saveSettings, updateAccount } from './accounts.js';
import { approveExpense, cashVoucher, createExpense, createIncome, createTransfer, docOwner, voidCashDoc, type CashActor } from './cash-docs.js';
import { goLive, goLiveDrain, goLiveState } from './golive.js';
import { runReconcile } from './jobs.js';
import { createJournal, entryDto, reverseJournal } from './journals.js';
import { dashboard, reportWorkbook, runReport } from './reports.js';
import { closeShift, currentShift, openShift, shiftReport } from './shifts.js';

const forbidden = (permission: string) => new ForbiddenException({ code: 'forbidden', details: { permission } });
const need = (ok: boolean, permission: string): void => {
  if (!ok) throw forbidden(permission);
};

/** An Idempotency-Key header (8–100 characters). */
function key(raw: string | undefined): string {
  const p = KeySchema.safeParse(raw);
  if (!p.success) throw new BadRequestException({ code: 'idempotency_key_required', message: { ar: 'مفتاح العملية مطلوب', en: 'Idempotency-Key header required' } });
  return p.data;
}

function cashActor(): CashActor {
  const u = currentUser();
  const a = actor();
  return { userId: u.id, ip: a.ip, canApprove: canApproveExpense(u), canTransfer: canTransferCash(u), atPos: ctx().station === 'pos' };
}

const KINDS: readonly CashDocKind[] = ['expense', 'income', 'transfer'];
const parseKind = (k: string): CashDocKind => {
  if (!(KINDS as readonly string[]).includes(k)) throw tableError(ACC_ERRORS, 'acc_doc_not_found');
  return k as CashDocKind;
};

const ATTACHMENT_MAX = ACC_LIMITS.attachmentMax;

/** The bytes of an attachment: PNG / JPEG / WebP / PDF by their magic numbers. */
function sniff(b: Buffer): string | null {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (b.length > 5 && b.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

@Catch(PayloadTooLargeException)
class AttachmentTooLargeFilter implements ExceptionFilter {
  catch(_e: PayloadTooLargeException, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<Response>().status(413).json({
      statusCode: 413, code: 'acc_attachment_too_large', message: { ar: 'الملف أكبر من ٣ ميجابايت.', en: 'The file is larger than 3 MB.' },
    });
  }
}

@Controller('api/acc')
export class AccountingController {
  /* ------------------------------------------------------------------ settings, chart, options */

  @Get('settings')
  settings(): Promise<AccSettings> {
    const u = currentUser();
    need(canReadAccounts(u) || canPostJournal(u) || (!isTeacherLimited(u) && userCan(u, 'settings:center')), 'acc:read');
    return loadSettings(tdb());
  }

  @Put('settings')
  saveSettings(@Body(new ZodPipe(SettingsSchema)) body: z.infer<typeof SettingsSchema>): Promise<AccSettings> {
    const u = currentUser();
    need(canPostJournal(u) || (!isTeacherLimited(u) && userCan(u, 'settings:center')), 'acc:journal');
    const who = actor();
    return runInTx((tx) => saveSettings(tx, body, who));
  }

  @Get('options')
  options(): Promise<AccOptions> {
    const u = currentUser();
    need(canUseCashPanel(u) || canSeeAccounting(u), 'expense:create|income:create|cash:shift');
    return accOptions(tdb(), ctx().lang, { userId: currentUser().id, canApprove: canApproveExpense(currentUser()) });
  }

  @Get('accounts')
  accounts(): Promise<AccAccountDto[]> {
    const u = currentUser();
    need(canReadAccounts(u) || canPostJournal(u), 'acc:read');
    return listAccounts(tdb(), canReadAccounts(u));
  }

  @Post('accounts')
  @Can('acc:journal')
  createAccount(@Body(new ZodPipe(AccountSchema)) body: z.infer<typeof AccountSchema>): Promise<AccAccountDto> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const who = actor();
    return runInTx((tx) => createAccount(tx, body, who));
  }

  @Patch('accounts/:id')
  @Can('acc:journal')
  updateAccount(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(AccountPatchSchema)) body: z.infer<typeof AccountPatchSchema>): Promise<AccAccountDto> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const who = actor();
    return runInTx((tx) => updateAccount(tx, id, body, who));
  }

  @Post('accounts/:id/archive')
  @HttpCode(200)
  @Can('acc:journal')
  archiveAccount(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(ArchiveSchema)) body: z.infer<typeof ArchiveSchema>): Promise<AccAccountDto> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const who = actor();
    return runInTx((tx) => archiveAccount(tx, id, body.active, who));
  }

  @Delete('accounts/:id')
  @Can('acc:journal')
  async deleteAccount(@Param('id', ParseIntPipe) id: number): Promise<{ ok: true }> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const who = actor();
    await runInTx((tx) => deleteAccount(tx, id, who));
    return { ok: true };
  }

  /* ------------------------------------------------------------------ shifts */

  @Get('shifts/current')
  @Can('cash:shift')
  current(): Promise<CurrentShift> {
    const u = currentUser();
    need(canUseShift(u), 'cash:shift');
    return currentShift(tdb(), u.id, ctx().lang);
  }

  @Post('shifts')
  @Can('cash:shift')
  open(@Body(new ZodPipe(ShiftOpenSchema)) body: z.infer<typeof ShiftOpenSchema>): Promise<ShiftDto> {
    const u = currentUser();
    need(canUseShift(u), 'cash:shift');
    const who = { ...actor(), userId: u.id };
    return runInTx((tx) => openShift(tx, body, who, ctx().lang));
  }

  @Post('shifts/:id/close')
  @HttpCode(200)
  close(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(ShiftCloseSchema)) body: z.infer<typeof ShiftCloseSchema>): Promise<ShiftReport> {
    const u = currentUser();
    need(canUseShift(u) || canPostJournal(u), 'cash:shift');
    const who = { ...actor(), userId: u.id, canCloseOthers: canPostJournal(u) };
    return runInTx((tx) => closeShift(tx, id, body, who, ctx().lang));
  }

  @Get('shifts/:id/report')
  async report(@Param('id', ParseIntPipe) id: number): Promise<ShiftReport> {
    const u = currentUser();
    need(canUseShift(u) || canReadAccounts(u), 'cash:shift');
    if (!canReadAccounts(u)) {
      const s = await one<{ userId: number }>(tdb(), sql`select user_id as "userId" from cash_sessions where id = ${id}`);
      if (s && s.userId !== u.id) throw forbidden('acc:read');
    }
    return shiftReport(tdb(), id, ctx().lang);
  }

  /* ------------------------------------------------------------------ cash documents */

  @Post('expenses')
  @Can('expense:create')
  expense(@Body(new ZodPipe(ExpenseSchema)) body: z.infer<typeof ExpenseSchema>, @Headers('idempotency-key') rawKey?: string): Promise<CashDocResponse> {
    need(canCreateExpense(currentUser()), 'expense:create');
    const k = key(rawKey);
    const who = cashActor();
    return runInTx((tx) => createExpense(tx, body, k, who));
  }

  @Post('expense/:id/approve')
  @HttpCode(200)
  @Can('expense:approve')
  approve(@Param('id', ParseIntPipe) id: number): Promise<CashDocResponse> {
    need(canApproveExpense(currentUser()), 'expense:approve');
    const who = cashActor();
    return runInTx((tx) => approveExpense(tx, id, who));
  }

  @Post('income')
  @Can('income:create')
  income(@Body(new ZodPipe(IncomeSchema)) body: z.infer<typeof IncomeSchema>, @Headers('idempotency-key') rawKey?: string): Promise<CashDocResponse> {
    need(canCreateIncome(currentUser()), 'income:create');
    const k = key(rawKey);
    const who = cashActor();
    return runInTx((tx) => createIncome(tx, body, k, who));
  }

  @Post('transfers')
  transfer(@Body(new ZodPipe(TransferSchema)) body: z.infer<typeof TransferSchema>, @Headers('idempotency-key') rawKey?: string): Promise<CashDocResponse> {
    const u = currentUser();
    need(body.kind === 'transfer' ? canTransferCash(u) : canUseShift(u), body.kind === 'transfer' ? 'cash:transfer' : 'cash:shift');
    const k = key(rawKey);
    const who = cashActor();
    return runInTx((tx) => createTransfer(tx, body, k, who));
  }

  @Post(':kind/:id/void')
  @HttpCode(200)
  voidDoc(@Param('kind') rawKind: string, @Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(VoidSchema)) body: z.infer<typeof VoidSchema>): Promise<CashDocResponse> {
    const kind = parseKind(rawKind);
    const u = currentUser();
    if (kind === 'expense') need(canApproveExpense(u), 'expense:approve');
    else if (kind === 'income') need(canPostJournal(u) || canApproveExpense(u), 'acc:journal');
    else need(canTransferCash(u), 'cash:transfer');
    const who = cashActor();
    return runInTx((tx) => voidCashDoc(tx, kind, id, body, who));
  }

  @Get(':kind/:id/voucher')
  async voucher(@Param('kind') rawKind: string, @Param('id', ParseIntPipe) id: number): Promise<CashVoucherData> {
    const kind = parseKind(rawKind);
    const u = currentUser();
    need(canSeeAccounting(u) || canUseCashPanel(u), 'acc:read');
    if (!canReadAccounts(u) && !canApproveExpense(u)) {
      const by = await docOwner(tdb(), kind, id);
      if (by === undefined) throw tableError(ACC_ERRORS, 'acc_doc_not_found');
      if (by !== u.id) throw forbidden('acc:read');
    }
    return cashVoucher(tdb(), kind, id, ctx().lang);
  }

  @Post('attachments')
  @Can('expense:create')
  @UseFilters(AttachmentTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', { storage: multer.memoryStorage(), limits: { fileSize: ATTACHMENT_MAX, files: 1, fields: 2 } }))
  async attach(@UploadedFile() file: { buffer: Buffer; size: number } | undefined): Promise<{ id: number }> {
    const u = currentUser();
    need(canCreateExpense(u), 'expense:create');
    if (!file?.buffer?.length) throw new BadRequestException({ code: 'acc_attachment_required', message: { ar: 'اختر صورة أو ملف PDF.', en: 'Choose an image or a PDF.' } });
    const mime = sniff(file.buffer);
    if (!mime) throw new BadRequestException({ code: 'acc_attachment_type', message: { ar: 'الملف يجب أن يكون صورة (PNG أو JPEG أو WebP) أو PDF.', en: 'The file must be a PNG, JPEG or WebP image or a PDF.' } });
    return runInTx(async (tx) => {
      // the center's quota and the user's share of it (serialized: one advisory lock per center database)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('acc-attachments'))`);
      const used = await one<{ n: number; mine: number }>(tx, sql`
        select coalesce(sum(size), 0)::bigint as n, coalesce(sum(size) filter (where created_by = ${u.id}), 0)::bigint as mine from acc_attachments`);
      if (Number(used?.n ?? 0) + file.buffer.length > ACC_LIMITS.attachmentsTotalMax) throw tableError(ACC_ERRORS, 'acc_attachment_quota');
      if (Number(used?.mine ?? 0) + file.buffer.length > ACC_LIMITS.attachmentsPerUserMax) throw tableError(ACC_ERRORS, 'acc_attachment_user_quota');
      return (await one<{ id: number }>(tx, sql`
        insert into acc_attachments (mime, size, data, created_by) values (${mime}, ${file.buffer.length}, ${file.buffer}, ${u.id}) returning id`))!;
    });
  }

  @Get('attachments/:id')
  async attachment(@Param('id', ParseIntPipe) id: number, @Res() res: Response): Promise<void> {
    const u = currentUser();
    need(!isTeacherLimited(u) && (userCan(u, 'expense:read') || canReadAccounts(u) || canApproveExpense(u)), 'expense:read');
    // through the expense that holds it: its recorder, acc:read or expense:approve; one no expense holds yet: its uploader
    const a = await one<{ mime: string; data: Buffer; by: number | null; recorder: number | null; held: boolean }>(tdb(), sql`
      select a.mime, a.data, a.created_by as by, e.created_by as recorder, e.id is not null as held
      from acc_attachments a left join acc_expenses e on e.attachment_id = a.id where a.id = ${id} limit 1`);
    if (!a) throw tableError(ACC_ERRORS, 'acc_doc_not_found');
    const mayAll = canReadAccounts(u) || canApproveExpense(u);
    if (a.held ? !(mayAll || a.recorder === u.id) : a.by !== u.id) throw tableError(ACC_ERRORS, 'acc_attachment_not_yours');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.type(a.mime).send(a.data);
  }

  /* ------------------------------------------------------------------ journal, reports */

  @Get('entries/:id')
  @Can('acc:read')
  entry(@Param('id', ParseIntPipe) id: number): Promise<AccEntryDto> {
    need(canReadAccounts(currentUser()), 'acc:read');
    return entryDto(tdb(), id, ctx().lang);
  }

  @Post('journals')
  @Can('acc:journal')
  async journal(@Body(new ZodPipe(JournalSchema)) body: z.infer<typeof JournalSchema>, @Headers('idempotency-key') rawKey?: string): Promise<AccEntryDto> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const k = key(rawKey);
    const who = actor();
    return runInTx((tx) => createJournal(tx, body, k, who, ctx().lang));
  }

  @Post('journals/:id/reverse')
  @HttpCode(200)
  @Can('acc:journal')
  reverse(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(ReasonSchema)) body: z.infer<typeof ReasonSchema>): Promise<AccEntryDto> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const who = actor();
    return runInTx((tx) => reverseJournal(tx, id, body.reason, who, ctx().lang));
  }

  @Get('reports/:kind')
  @Can('acc:read')
  async reportOf(@Param('kind', new ZodPipe(ReportKindSchema)) kind: AccReportKind, @Query(new ZodPipe(ReportQuerySchema)) q: z.infer<typeof ReportQuerySchema>): Promise<unknown> {
    need(canReadAccounts(currentUser()), 'acc:read');
    const data = await runReport(tdb(), kind, q, ctx().lang);
    if (q.format !== 'xlsx') return data;
    const f = await reportWorkbook(kind, data, ctx().lang);
    return new StreamableFile(f.buffer, { type: XLSX_MIME, disposition: attachmentDisposition(f.fileName), length: f.buffer.length });
  }

  /** POST /api/acc/reconcile — run the reconciliation now (bounded by a statement timeout) and store it. */
  @Post('reconcile')
  @HttpCode(200)
  @Can('acc:journal')
  reconcileNow(): Promise<AccReconciliation> {
    need(canPostJournal(currentUser()), 'acc:journal');
    return runReconcile(tdb(), cairoToday());
  }

  /** GET /api/acc/go-live — the stage and every treasury's ledger balance (the go-live step). */
  @Get('go-live')
  goLiveState(): Promise<AccGoLiveState> {
    const u = currentUser();
    need(canReadAccounts(u) || canPostJournal(u), 'acc:read');
    return goLiveState(tdb());
  }

  /** POST /api/acc/go-live — the treasuries' real balances; the differences against «جاري المالك»; the center goes live. */
  @Post('go-live')
  @HttpCode(200)
  @Can('acc:journal')
  async goLive(@Body(new ZodPipe(GoLiveSchema)) body: z.infer<typeof GoLiveSchema>): Promise<AccSettings> {
    need(canPostJournal(currentUser()), 'acc:journal');
    const who = actor();
    // the queue since the backfill first, in short transactions of its own (the go-live's own transaction stays short)
    await goLiveDrain(tdb());
    await runInTx((tx) => goLive(tx, body, who));
    return loadSettings(tdb());
  }

  @Get('dashboard')
  @Can('acc:read')
  dashboard(): Promise<AccDashboard> {
    need(canReadAccounts(currentUser()), 'acc:read');
    return dashboard(tdb(), ctx().lang);
  }
}
