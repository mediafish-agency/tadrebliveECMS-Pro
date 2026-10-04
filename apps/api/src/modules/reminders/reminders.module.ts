import { Module } from '@nestjs/common';
import { RemindersController } from './reminders.controller.js';

/** WhatsApp reminders to guardians (absences + money due) via one-tap wa.me links, with a send log. */
@Module({ controllers: [RemindersController] })
export class RemindersModule {}
