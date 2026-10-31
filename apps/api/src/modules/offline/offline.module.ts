import { Module } from '@nestjs/common';
import { OfflineStaffController } from './offline.controller.js';

/** The desktop's offline work (docs/DESKTOP-OFFLINE-PLAN.md). Imported by PcsModule: approval is what it stands on. */
@Module({ controllers: [OfflineStaffController] })
export class OfflineModule {}
