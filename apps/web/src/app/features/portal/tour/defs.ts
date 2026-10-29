/**
 * «الجولة الإرشادية» of the student and guardian portal (surface `portal`; Package B writes them — docs/TOURS.md).
 * Texts: the i18n scope `portal-tour` (apps/web/public/i18n/portal-tour/{ar,en}.json), keys `<tourId>.<stepId>.title|text`.
 * Lazy like the staff ones: the portal shell imports this file with import() when a tour starts. Never import staff
 * code here (portal-boundary.spec.ts): only @ecms/shared and @ecms/client/tour/*.
 */
import type { TourDef } from '@ecms/shared';

export const PORTAL_TOURS: readonly TourDef[] = [];
