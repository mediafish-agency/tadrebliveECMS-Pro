import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller.js';

/** OWNER: A4. KPIs, today's sessions, overdue list, collections chart. */
@Module({ controllers: [DashboardController] })
export class DashboardModule {}
