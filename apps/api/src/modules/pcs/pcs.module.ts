import { Module } from '@nestjs/common';
import { OfflineModule } from '../offline/offline.module.js';
import { PcAppController, PcsController } from './pcs.controller.js';

/** «أجهزة الكمبيوتر» (D1): the center settings' routes and the desktop app's own. Registered in app.module.ts. */
@Module({ imports: [OfflineModule], controllers: [PcsController, PcAppController] })
export class PcsModule {}
