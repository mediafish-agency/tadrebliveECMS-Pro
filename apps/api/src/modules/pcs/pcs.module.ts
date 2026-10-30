import { Module } from '@nestjs/common';
import { PcAppController, PcsController } from './pcs.controller.js';

/** «أجهزة الكمبيوتر» (D1): the center settings' routes and the desktop app's own. Registered in app.module.ts. */
@Module({ controllers: [PcsController, PcAppController] })
export class PcsModule {}
