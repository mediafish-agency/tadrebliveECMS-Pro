import { Module } from '@nestjs/common';
import { EngineService } from './engine.service.js';
import { ExportService } from './export.service.js';
import { GenericController } from './generic.controller.js';

/**
 * Generic model engine: `/api/m/:model/*` (search, read_group, name_search, CRUD, bulk, export).
 * EngineService is exported for domain modules that want registry-aware reads/writes with hooks + audit.
 */
@Module({
  controllers: [GenericController],
  providers: [EngineService, ExportService],
  exports: [EngineService, ExportService],
})
export class RegistryModule {}
