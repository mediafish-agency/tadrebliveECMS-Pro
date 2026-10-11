import { inject } from '@angular/core';
import { Router, type CanActivateFn, type CanDeactivateFn } from '@angular/router';
import { canEditSite, canPublishSite, isTeacherLimited, userCan, type PermUser } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';

/**
 * Who may do what in «الموقع الإلكتروني» (docs/SAAS-DESIGN.md §6 «Permissions»): site:edit (drafts, settings, theme,
 * media) and site:publish, never for a teacher-limited user (canEditSite / canPublishSite); the teacher public tab also
 * needs teacher:update and the group tab group:update; the inquiries «طلبات الالتحاق» are the engine model's
 * site-inquiry:read (a teacher-limited user sees no rows, so no menu entry either).
 */
export interface WebsiteAccess {
  edit: boolean;
  publish: boolean;
  teachers: boolean;
  groups: boolean;
  inquiries: boolean;
}

export function websiteAccess(u: PermUser | null | undefined): WebsiteAccess {
  const edit = canEditSite(u);
  return {
    edit,
    publish: canPublishSite(u),
    teachers: edit && userCan(u, 'teacher:update'),
    groups: edit && userCan(u, 'group:update'),
    inquiries: !!u && !isTeacherLimited(u) && userCan(u, 'site-inquiry:read'),
  };
}

/** Where /settings/website takes a user: the builder, the inquiries list (the front desk), or nowhere (home). */
export function websiteEntry(u: PermUser | null | undefined): 'builder' | 'inquiries' | 'none' {
  const a = websiteAccess(u);
  if (a.edit || a.publish) return 'builder';
  return a.inquiries ? 'inquiries' : 'none';
}

/** The inquiries list «طلبات الالتحاق» (the engine list of `site-inquiry`). */
export const INQUIRIES_LINK = '/m/site-inquiry';

/** The builder's canActivate: a secretary goes to the inquiries, a teacher (or anyone else) home. */
export const websiteGuard: CanActivateFn = () => {
  const router = inject(Router);
  switch (websiteEntry(inject(AuthService).user())) {
    case 'builder': return true;
    case 'inquiries': return router.parseUrl(INQUIRIES_LINK);
    default: return router.parseUrl('/');
  }
};

/** A routed editor that saves what is pending (and asks when it cannot) before the route changes. */
export interface LeavableEditor {
  canLeave(): boolean | Promise<boolean>;
}

export const leaveEditorGuard: CanDeactivateFn<LeavableEditor> = (editor) => editor?.canLeave?.() ?? true;
