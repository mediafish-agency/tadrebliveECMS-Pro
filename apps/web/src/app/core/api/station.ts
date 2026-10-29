import { ACC_STATION_HEADER, ACC_STATION_POS } from '@ecms/shared';

/**
 * «الحسابات» (docs/ACCOUNTING.md §5): the reception screen's API calls say so (`x-ecms-station: pos`), so the server
 * applies «يشترط فتح وردية لتحصيل النقدية» there only (a user's cash goes into their open shift on any screen; without
 * one, a back-office receipt goes to the method's treasury). Keyed on the page the call is made from (/pos).
 */
export function stationHeaders(pathname: string): Record<string, string> {
  return /^\/pos(?:\/|$)/.test(pathname) ? { [ACC_STATION_HEADER]: ACC_STATION_POS } : {};
}
