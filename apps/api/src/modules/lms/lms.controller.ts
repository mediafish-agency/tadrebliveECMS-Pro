import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import type {
  LmsBulkRetryResult, LmsCatalogResponse, LmsLookupResult, LmsMappingsResponse, LmsMappingsUpdateResult, LmsSettingsDto,
  LmsStatus, LmsStudentLms, LmsSubscriptionRow, LmsTestResult,
} from '@ecms/shared';
import { ReadOnlySafe } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { actor } from '../billing/access.js';
import { lookupAccounts, setManualAccount, studentLms } from './lms-accounts.js';
import { getCatalog, invalidateCatalog } from './lms-catalog.js';
import { getMappings, putMappings } from './lms-mapping.js';
import { assertManageLms, assertSeeLms, assertSyncLms } from './lms-runtime.js';
import { loadSettings, lmsStatus, saveSettings, settingsDto, testSettings } from './lms-settings.js';
import { holdRow, releaseRow, retryRow, retryRows, skipRow } from './lms-subscriptions.js';
import {
  LmsAccountUpdateSchema, LmsBulkRetrySchema, LmsCatalogQuerySchema, LmsLookupSchema, LmsMappingsUpdateSchema, LmsHoldSchema, LmsRetrySchema,
  LmsSettingsUpdateSchema, LmsTestRequestSchema,
} from './lms.schemas.js';

/**
 * LMS integration REST (API.lms.*, docs/LMS.md). `lms:manage` = keys, environment, instance, catalog, mappings;
 * `lms:sync` = subscription actions, student account, lookup. Teacher-limited users are refused everywhere, whatever
 * their roles grant (canManageLms / canSyncLms). The subscriptions list is the generic engine (/api/m/lms-subscription).
 */
@Controller('api/lms')
export class LmsController {
  /** GET /api/lms/status — either permission. */
  @Get('status')
  status(): Promise<LmsStatus> {
    assertSeeLms();
    return lmsStatus(tdb());
  }

  /** GET /api/lms/settings — the secret is never returned (hasSecret, secretUpdatedAt only). */
  @Get('settings')
  async getSettings(): Promise<LmsSettingsDto> {
    assertManageLms();
    return settingsDto(await loadSettings(tdb()));
  }

  /** PUT /api/lms/settings — LMS call first (when needed), then the transaction; audited without the secret. */
  @Put('settings')
  async putSettings(@Body(new ZodPipe(LmsSettingsUpdateSchema)) body: z.infer<typeof LmsSettingsUpdateSchema>): Promise<LmsSettingsDto> {
    assertManageLms();
    const tenant = currentTenant();
    const out = await saveSettings(tenant, body, actor());
    invalidateCatalog(tenant.id);
    return out;
  }

  /** POST /api/lms/settings/test — get_instances with the given (else saved) values; an LMS refusal is `ok: false`. */
  @Post('settings/test')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@Body(new ZodPipe(LmsTestRequestSchema)) body: z.infer<typeof LmsTestRequestSchema>): Promise<LmsTestResult> {
    assertManageLms();
    return testSettings(currentTenant(), body ?? {});
  }

  /** GET /api/lms/catalog?refresh=1 — cached 10 min per (center, environment, instance). */
  @Get('catalog')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  catalog(@Query(new ZodPipe(LmsCatalogQuerySchema)) q: { refresh: boolean }): Promise<LmsCatalogResponse> {
    assertManageLms();
    return getCatalog(currentTenant(), tdb(), { refresh: q.refresh });
  }

  /** GET /api/lms/mappings — either permission. */
  @Get('mappings')
  mappings(): Promise<LmsMappingsResponse> {
    assertSeeLms();
    return getMappings(tdb());
  }

  /** PUT /api/lms/mappings — {set, clear}; affected (student, month) pairs are queued in the same transaction. */
  @Put('mappings')
  saveMappings(@Body(new ZodPipe(LmsMappingsUpdateSchema)) body: z.infer<typeof LmsMappingsUpdateSchema>): Promise<LmsMappingsUpdateResult> {
    assertManageLms();
    return putMappings(currentTenant(), body, actor());
  }

  /** POST /api/lms/subscriptions/retry — bulk: {ids} or {status} ('attention' = تحتاج متابعة). */
  @Post('subscriptions/retry')
  @HttpCode(200)
  retryMany(@Body(new ZodPipe(LmsBulkRetrySchema)) body: z.infer<typeof LmsBulkRetrySchema>): Promise<LmsBulkRetryResult> {
    assertSyncLms();
    return retryRows(currentTenant(), body);
  }

  /** POST /api/lms/subscriptions/:id/retry — {confirmInDoubt?}. */
  @Post('subscriptions/:id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(LmsRetrySchema)) body: z.infer<typeof LmsRetrySchema>): Promise<LmsSubscriptionRow> {
    assertSyncLms();
    return retryRow(currentTenant(), id, body?.confirmInDoubt === true);
  }

  /** POST /api/lms/subscriptions/:id/skip — a row that never reached the LMS → disabled ('skipped'). */
  @Post('subscriptions/:id/skip')
  @HttpCode(200)
  skip(@Param('id', ParseIntPipe) id: number): Promise<LmsSubscriptionRow> {
    assertSyncLms();
    return skipRow(id);
  }

  /** POST /api/lms/subscriptions/:id/hold — «إيقاف مؤقت» of the row's course {reason?} (audited). */
  @Post('subscriptions/:id/hold')
  @HttpCode(200)
  hold(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(LmsHoldSchema)) body: z.infer<typeof LmsHoldSchema>): Promise<LmsSubscriptionRow> {
    assertSyncLms();
    return holdRow(currentTenant(), id, body?.reason ?? null, actor());
  }

  /** POST /api/lms/subscriptions/:id/release — «استئناف» (audited). */
  @Post('subscriptions/:id/release')
  @HttpCode(200)
  release(@Param('id', ParseIntPipe) id: number): Promise<LmsSubscriptionRow> {
    assertSyncLms();
    return releaseRow(currentTenant(), id, actor());
  }

  /** GET /api/lms/students/:id — the student tab «المنصة». */
  @Get('students/:id')
  student(@Param('id', ParseIntPipe) id: number): Promise<LmsStudentLms> {
    assertSyncLms();
    return studentLms(tdb(), id);
  }

  /** PUT /api/lms/students/:id/account — «رقم حساب المنصة» (null clears); audited. */
  @Put('students/:id/account')
  account(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(LmsAccountUpdateSchema)) body: z.infer<typeof LmsAccountUpdateSchema>): Promise<LmsStudentLms> {
    assertSyncLms();
    return setManualAccount(currentTenant(), id, body.accountNumber, actor(), body.force === true);
  }

  /** POST /api/lms/students/:id/lookup — candidates from the LMS; nothing is stored (open in read_only, «اشتراك المركز»). */
  @Post('students/:id/lookup')
  @HttpCode(200)
  @ReadOnlySafe()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  lookup(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(LmsLookupSchema)) body: z.infer<typeof LmsLookupSchema>): Promise<LmsLookupResult> {
    assertSyncLms();
    return lookupAccounts(currentTenant(), id, body?.identifier, actor());
  }
}
