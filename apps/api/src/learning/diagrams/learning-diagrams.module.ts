/**
 * L-D (Phase 9b, depth) — diagrams and molecules (learning/diagrams/**): LearningDiagramsController + its service, the
 * server's SVG renderer (diagram-svg.ts), OpenChemLib's structures (molecule-svg.ts; OpenChemLib itself only in the molecule
 * worker, molecule-runner.ts / molecule-ocl.ts, started on the first structure), the SVG store
 * (svg-media.ts) and the documents' diagram resolution (doc-diagrams.ts: docMedia entries, the content check). Imported by
 * LearningAuthoringModule (learning.module.ts is never edited); LimitsModule gives the quota its resolver (LIMITS_RESOLVER).
 */
import { Module } from '@nestjs/common';
import { LimitsModule } from '../../core/limits/limits.module.js';
import { LearningDiagramsController } from './diagrams.controller.js';
import { LearningDiagramsService } from './diagrams.service.js';

@Module({
  imports: [LimitsModule],
  controllers: [LearningDiagramsController],
  providers: [LearningDiagramsService],
  exports: [LearningDiagramsService],
})
export class LearningDiagramsModule {}
