import type { CenterSiteHeader } from '@ecms/shared';

/**
 * OWNER: W7 (Phase 4). The website builder's «بوابة أولياء الأمور» switch on the header being edited: on = `portalLogin:
 * true`; off = the key dropped again — or `false` when the stored header holds the key — so switching on and back off
 * leaves the form equal to what is stored (no false «تعديلات غير محفوظة»). Absent = off (CenterSiteHeader.portalLogin).
 */
export function withPortalLogin(header: CenterSiteHeader, on: boolean, stored: CenterSiteHeader | null | undefined): CenterSiteHeader {
  const { portalLogin: _was, ...rest } = header;
  if (on) return { ...rest, portalLogin: true };
  return stored && 'portalLogin' in stored ? { ...rest, portalLogin: false } : rest;
}
