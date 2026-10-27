/**
 * Every staff tour definition (surfaces `staff` and `pos`): the lazy chunk TourService imports when a tour starts —
 * never import this file from eager code (the shell, the top bar). Texts: the i18n scope `tour`
 * (apps/web/public/i18n/tour/{ar,en}.json), keys `<tourId>.<stepId>.title|text` by default. docs/TOURS.md explains how
 * to add one; core/tour/tour-registry.spec.ts checks every definition (ids, anchors, keys, routes, coverage).
 */
import type { TourDef } from '@ecms/shared';
import { DASHBOARD_TOUR } from './dashboard';
import { ENGINE_TOURS } from './engine';
import { LEARNING_TOURS } from './learning';
import { WEBSITE_TOURS } from './website';

/** Package A: the welcome, the dashboard, the engine list and form, the POS, the «أرني كيف» task tours. */
const PACKAGE_A: readonly TourDef[] = [DASHBOARD_TOUR, ...ENGINE_TOURS];

/** Package B: every other staff screen (one file per area: attendance.ts, settings.ts, learning.ts, website.ts…). */
const PACKAGE_B: readonly TourDef[] = [...LEARNING_TOURS, ...WEBSITE_TOURS];

export const STAFF_TOURS: readonly TourDef[] = [...PACKAGE_A, ...PACKAGE_B];
