import { Injectable, inject } from '@angular/core';
import type { PortalChildrenResponse, PortalOverview } from '@ecms/shared';
import { I18nService } from '../i18n/i18n.service';
import { PortalApi } from './portal-api';
import { PortalSessionPort } from './portal-session.port';

/**
 * OWNER: W6 (Phase 4). What the portal's pages share while the session lasts: the students this number sees (the cards
 * of /portal, the switcher of /portal/s/:id) and each student's overview (a card's figures, the overview tab). Kept per
 * session epoch and language (names and grades come in the reader's language); a failed load is never kept, so the
 * next visit asks again. Nothing is cached across sessions or in storage.
 */
@Injectable({ providedIn: 'root' })
export class PortalData {
  private api = inject(PortalApi);
  private session = inject(PortalSessionPort);
  private i18n = inject(I18nService);

  private key = '';
  private childrenP: Promise<PortalChildrenResponse> | null = null;
  private overviews = new Map<number, Promise<PortalOverview>>();

  /** The students and the sections (once per session and language; `force` asks again). */
  children(force = false): Promise<PortalChildrenResponse> {
    this.sync();
    if (force || !this.childrenP) {
      const fresh = this.api.children();
      this.childrenP = fresh;
      fresh.catch(() => {
        if (this.childrenP === fresh) this.childrenP = null;
      });
    }
    return this.childrenP;
  }

  /** One student's overview (once per session and language; `force` asks again). */
  overview(id: number, force = false): Promise<PortalOverview> {
    this.sync();
    const cached = force ? undefined : this.overviews.get(id);
    if (cached) return cached;
    const fresh = this.api.overview(id);
    this.overviews.set(id, fresh);
    fresh.catch(() => {
      if (this.overviews.get(id) === fresh) this.overviews.delete(id);
    });
    return fresh;
  }

  /** Everything goes (sign-out, language switch). */
  clear(): void {
    this.childrenP = null;
    this.overviews.clear();
  }

  private sync(): void {
    const key = `${this.session.epoch()}:${this.i18n.lang()}`;
    if (key !== this.key) {
      this.key = key;
      this.clear();
    }
  }
}
