import { Injectable, computed, inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { isPlatformRole, type PlatformRole } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { platformHome } from '../../core/auth/landing';
import { platformNavCan } from '../../core/layout/menu';

/**
 * What the signed-in platform staff member may do in the console (platform-perms.ts roles → permissions), the same
 * rule as the side menu (platformNavCan). The API enforces every permission again (@Can); this only hides what would
 * be refused.
 */
@Injectable({ providedIn: 'root' })
export class PlatformAccess {
  private auth = inject(AuthService);
  private readonly check = computed(() => platformNavCan(this.auth.user()));
  /** the member's platform role, when the session names one (owner when the API still sends the legacy `*`) */
  readonly role = computed<PlatformRole | null>(() => {
    const u = this.auth.user();
    const r = u?.roles.find(isPlatformRole) ?? null;
    return r ?? (u?.isOwner ? 'owner' : null);
  });
  readonly userId = computed(() => this.auth.user()?.id ?? null);

  can(perm: string): boolean {
    return this.check()(perm);
  }

  canAny(...perms: string[]): boolean {
    return perms.some((p) => this.can(p));
  }
}

/**
 * Route guard of a console page: the member's role holds one of `perms` (the menu's rule, platformNavCan), else the
 * member's console home (platformHome: the dashboard, the CMS for the content role — a page they may read). The API
 * refuses the page's requests anyway; this keeps a typed or old link from opening an empty page.
 */
export function requirePlatformPerm(...perms: string[]): CanActivateFn {
  return () => inject(PlatformAccess).canAny(...perms) || inject(Router).parseUrl(platformHome(inject(AuthService).user()));
}
