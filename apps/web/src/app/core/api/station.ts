import { ACC_STATION_HEADER, ACC_STATION_POS } from '@ecms/shared';

/**
 * «الحسابات» (docs/ACCOUNTING.md §5): the reception screen's API calls say so (`x-ecms-station: pos`), so the server
 * attaches cash to the cashier's open shift and applies «يشترط فتح وردية لتحصيل النقدية» there only — a receipt taken
 * in the back office goes to the main treasury without a shift. Keyed on the page the call is made from (/pos).
 */
export function stationHeaders(pathname: string): Record<string, string> {
  return /^\/pos(?:\/|$)/.test(pathname) ? { [ACC_STATION_HEADER]: ACC_STATION_POS } : {};
}
