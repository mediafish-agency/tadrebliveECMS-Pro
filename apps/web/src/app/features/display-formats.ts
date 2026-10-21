import type { DisplayFormat } from '../engine/display/display-text';
import { OPS_ALERT_FORMAT } from './admin/alerts/ops-alert-format';

/**
 * The registered display formats (engine/display/display-formats.ts: the DISPLAY_FORMATS token's default), one per
 * model: how its stored codes read in the generic list, cards and record page. Only the engine's lazy chunks read it, so
 * the initial bundle carries none of it; each entry is a few pure functions (no component, no Angular).
 */
export const DISPLAY_FORMAT_LIST: readonly DisplayFormat[] = [
  /** «التنبيهات» (/m/ops-alert): the kind, the subject and the details in the dashboard card's words */
  OPS_ALERT_FORMAT,
];
