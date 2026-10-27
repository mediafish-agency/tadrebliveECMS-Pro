/** Pure status gate for a resolved center (unit-tested). */
import { TENANT_RESET_FAILED_MESSAGE, TENANT_RESETTING_MESSAGE, type L } from '@ecms/shared';
import type { TenantRecord } from '../../db/types.js';

export interface GateRejection {
  status: number;
  code: string;
  message: L;
}

const NOT_FOUND: GateRejection = {
  status: 404, code: 'tenant_not_found',
  message: { ar: 'لا يوجد مركز على هذا العنوان', en: 'No center is served at this address' },
};

/** null = serve the request; otherwise the HTTP rejection for this center. */
export function gateTenant(t: (Pick<TenantRecord, 'status' | 'schemaVersion'> & { migrationError?: string | null }) | null, latestSchema: number): GateRejection | null {
  if (!t) return NOT_FOUND;
  switch (t.status) {
    case 'active':
      return t.schemaVersion < latestSchema
        ? { status: 503, code: 'tenant_upgrading', message: { ar: 'جارٍ تحديث النظام الآن. حاول مرة أخرى بعد دقيقة.', en: 'We are upgrading this center, try again in a minute' } }
        : null;
    case 'provisioning':
      return { status: 503, code: 'tenant_provisioning', message: { ar: 'جارٍ تجهيز المركز الآن. انتظر قليلًا.', en: 'This center is being set up, please wait' } };
    case 'suspended':
      return { status: 423, code: 'tenant_suspended', message: { ar: 'حساب المركز موقوف مؤقتًا. تواصل مع الدعم الفني.', en: 'This center is suspended, contact support' } };
    // a wipe job runs (center-wipe.ts); a failure once something was destroyed waits for the console's «استكمال»
    case 'resetting':
      return t.migrationError
        ? { status: 503, code: 'tenant_reset_failed', message: TENANT_RESET_FAILED_MESSAGE }
        : { status: 503, code: 'tenant_resetting', message: TENANT_RESETTING_MESSAGE };
    default:
      return NOT_FOUND;
  }
}
