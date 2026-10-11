/**
 * PORTAL_ACCESS_RESOLVER (contracts.ts) — A7's: the authorization rule, LIVE on every request. The p4-0 skeleton
 * answers "no student" for every phone, so every portal session call is 401 portal_no_access until A7 writes the
 * query (one statement over students.guardian_phone / students.phone / portal_contacts minus portal_blocks, filtered by
 * the settings; contracts.ts has the rule).
 */
import { Injectable } from '@nestjs/common';
import type { TenantConn } from '../../db/types.js';
import type { PortalAccessResolver, PortalSettingsRow } from '../contracts.js';

@Injectable()
export class PortalAccessService implements PortalAccessResolver {
  async studentIdsFor(_conn: TenantConn, _phoneE164: string, _settings: PortalSettingsRow): Promise<number[]> {
    return [];
  }

  async linksFor(_conn: TenantConn, _phoneE164: string, _settings: PortalSettingsRow): Promise<{ studentId: number; via: 'guardian' | 'student' | 'contact' }[]> {
    return [];
  }
}
