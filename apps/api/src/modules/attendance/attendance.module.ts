import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller.js';

/** OWNER: A4. Day cards, attendance sheet and batched save (with per-session charges). */
@Module({ controllers: [AttendanceController] })
export class AttendanceModule {}
