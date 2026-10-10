import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseIntPipe, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { BulkResponse, M2O, ReadGroupResponse, RecordData, SearchResponse } from '@ecms/shared';
import { AnyHost, BillingAccess, ReadOnlySafe } from '../auth/decorators.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import {
  BulkBody, ExportBody, NameSearchBody, ReadGroupBody, RecordBody, SearchBody,
  type BulkBodyT, type ExportBodyT, type NameSearchBodyT, type ReadGroupBodyT, type SearchBodyT,
} from './dto.js';
import { EngineService } from './engine.service.js';
import { ExportService } from './export.service.js';

/** 404 (not 400) for a non-numeric id, so `/api/m/student/abc` behaves like an unknown record. */
const RecordId = new ParseIntPipe({ errorHttpStatusCode: 404 });

/**
 * Generic model API, served on center AND platform hosts (`bindingFor` picks the registry by host kind).
 * Permissions are checked per model/action in the engine (`<model>:<action>` on tenants, platform admin
 * on the platform host). `:model/import*` routes belong to the import module.
 * «اشتراك المركز» (Phase 2, auth/subscription-access.ts): search / read_group / name_search only read, so a read_only
 * center keeps browsing (@ReadOnlySafe); export is also the one thing a locked center's owner may still run
 * (@BillingAccess, §4.3 «export only»); create / update / remove / bulk are writes (untagged: 402 in read_only).
 */
@AnyHost()
@Controller('api/m')
export class GenericController {
  constructor(
    @Inject(EngineService) private readonly engine: EngineService,
    @Inject(ExportService) private readonly exporter: ExportService,
  ) {}

  @Post(':model/search')
  @HttpCode(200)
  @ReadOnlySafe()
  search(@Param('model') model: string, @Body(new ZodPipe(SearchBody)) body: SearchBodyT): Promise<SearchResponse> {
    return this.engine.search(model, body);
  }

  @Post(':model/read_group')
  @HttpCode(200)
  @ReadOnlySafe()
  readGroup(@Param('model') model: string, @Body(new ZodPipe(ReadGroupBody)) body: ReadGroupBodyT): Promise<ReadGroupResponse> {
    return this.engine.readGroup(model, body);
  }

  @Post(':model/name_search')
  @HttpCode(200)
  @ReadOnlySafe()
  nameSearch(@Param('model') model: string, @Body(new ZodPipe(NameSearchBody)) body: NameSearchBodyT): Promise<M2O[]> {
    return this.engine.nameSearch(model, body);
  }

  @Post(':model/bulk')
  @HttpCode(200)
  bulk(@Param('model') model: string, @Body(new ZodPipe(BulkBody)) body: BulkBodyT): Promise<BulkResponse> {
    return this.engine.bulk(model, body);
  }

  @Post(':model/export')
  @HttpCode(200)
  @BillingAccess()
  export(@Param('model') model: string, @Body(new ZodPipe(ExportBody)) body: ExportBodyT, @Res() res: Response): Promise<void> {
    return this.exporter.export(model, body, res);
  }

  @Get(':model/:id')
  get(@Param('model') model: string, @Param('id', RecordId) id: number): Promise<RecordData> {
    return this.engine.get(model, id);
  }

  @Post(':model')
  create(@Param('model') model: string, @Body(new ZodPipe(RecordBody)) body: Record<string, unknown>): Promise<RecordData> {
    return this.engine.create(model, body);
  }

  @Patch(':model/:id')
  update(
    @Param('model') model: string,
    @Param('id', RecordId) id: number,
    @Body(new ZodPipe(RecordBody)) body: Record<string, unknown>,
  ): Promise<RecordData> {
    return this.engine.update(model, id, body);
  }

  @Delete(':model/:id')
  @HttpCode(204)
  async remove(@Param('model') model: string, @Param('id', RecordId) id: number): Promise<void> {
    await this.engine.remove(model, id);
  }
}
