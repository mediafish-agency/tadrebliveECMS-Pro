import { Module } from '@nestjs/common';
import { RegistryModule } from '../registry/registry.module.js';
import { ImportCleanupService } from './import-cleanup.service.js';
import { ImportController } from './import.controller.js';
import { ImportFilesService } from './import-files.service.js';
import { ImportRunnerService } from './import-runner.service.js';
import { ImportStagingService } from './import-staging.service.js';
import { ImportStore } from './store/import-store.js';

/**
 * OWNER: A3. Excel/CSV import pipeline: upload → staging (NDJSON on disk) → mapping suggestion →
 * dry run → commit, plus the blank template and the error file. (Export lives in the engine, A1.)
 */
@Module({
  // ExportService: the error file shares the export slots (and their abort handling)
  imports: [RegistryModule],
  controllers: [ImportController],
  providers: [ImportStore, ImportStagingService, ImportRunnerService, ImportFilesService, ImportCleanupService],
  exports: [ImportStagingService, ImportRunnerService],
})
export class ImportExportModule {}
