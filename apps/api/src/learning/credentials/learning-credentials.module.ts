/**
 * L-A2 — student credentials (learning/credentials/**): POST/DELETE LEARNING_PATHS.studentCredential (issue / reset / disable the PIN of a code identity). The code sign-in itself is portal/auth/** (L-A2's hunks there).
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 */
import { Module } from '@nestjs/common';
import { LearningCredentialsController } from './credentials.controller.js';

@Module({ controllers: [LearningCredentialsController] })
export class LearningCredentialsModule {}
