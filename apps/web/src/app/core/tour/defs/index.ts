/**
 * Every staff tour definition (surfaces `staff` and `pos`): the lazy chunk TourService imports when a tour starts —
 * never import this file from eager code (the shell, the top bar). Texts: the i18n scope `tour`
 * (apps/web/public/i18n/tour/{ar,en}.json), keys `<tourId>.<stepId>.title|text` by default. docs/TOURS.md explains how
 * to add one; core/tour/tour-registry.spec.ts checks every definition (ids, anchors, keys, routes, coverage).
 */
import type { TourDef } from '@ecms/shared';
import { ACCOUNTING_TOURS } from './accounting';
import { ATTENDANCE_TOURS } from './attendance';
import { BOOKS_TOURS } from './books';
import { DASHBOARD_TOUR } from './dashboard';
import { DATA_TOURS } from './data';
import { ENGINE_TOURS } from './engine';
import { MODEL_FORM_TOURS } from './forms';
import { LEARNING_TOURS } from './learning';
import { LMS_TOURS } from './lms';
import { MESSAGES_TOURS } from './messages';
import { POS_TOUR } from './pos';
import { SETTINGS_TOURS } from './settings';
import { SETTINGS_EXTRA_TOURS } from './settings-extra';
import { TASK_TOURS } from './tasks';
import { WEBSITE_TOURS } from './website';
import { WELCOME_TOUR } from './welcome';

/** Package A: the welcome, the dashboard, the engine list and form, the POS, the «أرني كيف» task tours. */
const PACKAGE_A: readonly TourDef[] = [WELCOME_TOUR, DASHBOARD_TOUR, ...ENGINE_TOURS, POS_TOUR, ...TASK_TOURS];

/** Package B: every other staff screen (one file per area: attendance.ts, settings.ts, learning.ts, website.ts…). */
const PACKAGE_B: readonly TourDef[] = [
  // tour-b1: settings, attendance, messages, LMS, data, model forms
  ...SETTINGS_TOURS, ...SETTINGS_EXTRA_TOURS, ...ATTENDANCE_TOURS, ...MESSAGES_TOURS, ...LMS_TOURS, ...DATA_TOURS, ...MODEL_FORM_TOURS,
  // tour-b2: «التعلّم», the website builder
  ...LEARNING_TOURS, ...WEBSITE_TOURS,
  // tour-int: «الكتب والمذكرات» (inventory phase 1)
  ...BOOKS_TOURS,
  // ACC-1: «الحسابات»
  ...ACCOUNTING_TOURS,
];

export const STAFF_TOURS: readonly TourDef[] = [...PACKAGE_A, ...PACKAGE_B];
