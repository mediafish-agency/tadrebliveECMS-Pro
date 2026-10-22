/**
 * L-D routes (@ecms/shared LEARNING_PATHS diagrams / diagram(id) / molecules): @LearningStaff() (404 learn_disabled until
 * the platform lists the center — the OFF invariant: nothing here answers while «التعلّم» is off) + @Can(learning:teach);
 * writes untagged (402 in read_only, like images). The record rule is the service's.
 *   GET  diagrams ?q&before        LrnDiagramDto[]
 *   POST diagrams                  LrnDiagramWrite → LrnDiagramDto (version 1)
 *   GET  diagrams/:id ?version     LrnDiagramDto (that version's spec and files; default the current)
 *   PUT  diagrams/:id              LrnDiagramWrite → LrnDiagramDto (the next version; an unchanged spec: the same)
 *   POST molecules                 LrnMoleculeRequest → LrnMoleculeDto
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { LrnDiagramDto, LrnMoleculeDto } from '@ecms/shared';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import {
  DiagramGetQuerySchema, DiagramListQuerySchema, DiagramWriteSchema, LearningDiagramsService, MoleculeRequestSchema,
  type DiagramGetQuery, type DiagramListQuery, type DiagramWriteBody, type MoleculeRequestBody,
} from './diagrams.service.js';

@LearningStaff()
@Controller('api/learning')
export class LearningDiagramsController {
  constructor(private readonly diagrams: LearningDiagramsService) {}

  @Get('diagrams') @Can('learning:teach')
  list(@Query(new ZodPipe(DiagramListQuerySchema)) q: DiagramListQuery): Promise<LrnDiagramDto[]> {
    return this.diagrams.list(q);
  }

  @Post('diagrams') @Can('learning:teach')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  create(@Body(new ZodPipe(DiagramWriteSchema)) body: DiagramWriteBody): Promise<LrnDiagramDto> {
    return this.diagrams.create(body);
  }

  @Get('diagrams/:id') @Can('learning:teach')
  get(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(DiagramGetQuerySchema)) q: DiagramGetQuery): Promise<LrnDiagramDto> {
    return this.diagrams.get(id, q);
  }

  @Put('diagrams/:id') @Can('learning:teach')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  update(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(DiagramWriteSchema)) body: DiagramWriteBody): Promise<LrnDiagramDto> {
    return this.diagrams.update(id, body);
  }

  @Post('molecules') @Can('learning:teach')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  molecule(@Body(new ZodPipe(MoleculeRequestSchema)) body: MoleculeRequestBody): Promise<LrnMoleculeDto> {
    return this.diagrams.molecule(body);
  }
}
