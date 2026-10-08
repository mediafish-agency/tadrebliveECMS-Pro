import { Module } from '@nestjs/common';
import { StudentCardsController } from './cards.controller.js';
import { KioskController } from './kiosk.controller.js';
import { PosController } from './pos.controller.js';

/** The reception screen «شاشة الاستقبال», the self check-in device and the student cards (pos.ts, docs/CONTRACTS.md). */
@Module({ controllers: [PosController, KioskController, StudentCardsController] })
export class PosModule {}
