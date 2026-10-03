/** Pure status gate for a resolved center (unit-tested). */
import type { L } from '@ecms/shared';
import type { TenantRecord } from '../../db/types.js';

export interface GateRejection {
  status: number;
  code: string;
  message: L;
}

const NOT_FOUND: GateRejection = {
  status: 404, code: 'tenant_not_found',
  message: { ar: 'السنتر ده مش موجود على العنوان ده', en: 'No center is served at this address' },
};

/** null = serve the request; otherwise the HTTP rejection for this center. */
export function gateTenant(t: Pick<TenantRecord, 'status' | 'schemaVersion'> | null, latestSchema: number): GateRejection | null {
  if (!t) return NOT_FOUND;
  switch (t.status) {
    case 'active':
      return t.schemaVersion < latestSchema
        ? { status: 503, code: 'tenant_upgrading', message: { ar: 'بنحدّث السيستم دلوقتي، جرّب كمان دقيقة', en: 'We are upgrading this center, try again in a minute' } }
        : null;
    case 'provisioning':
      return { status: 503, code: 'tenant_provisioning', message: { ar: 'السنتر بيتجهز دلوقتي، استنى شوية', en: 'This center is being set up, please wait' } };
    case 'suspended':
      return { status: 423, code: 'tenant_suspended', message: { ar: 'حساب السنتر متوقف مؤقتًا، كلّم الإدارة', en: 'This center is suspended, contact support' } };
    default:
      return NOT_FOUND;
  }
}
