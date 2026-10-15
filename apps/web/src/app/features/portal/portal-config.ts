import { Injectable, signal } from '@angular/core';
import type { PortalAuthConfig } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). The center's portal config (API.portal.auth.config: name, logo, theme, how to sign in), loaded once
 * by the shell; the pages read it here. Pages are drawn only once it is set (the shell's `open` state).
 */
@Injectable({ providedIn: 'root' })
export class PortalConfig {
  readonly config = signal<PortalAuthConfig | null>(null);
}
