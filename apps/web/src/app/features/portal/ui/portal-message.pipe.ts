import { Pipe, inject, type PipeTransform } from '@angular/core';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import type { PortalMessage } from '@ecms/client/portal/portal-errors';

/** A PortalMessage (portal-errors.ts) as text in the reader's language: `{{ store.error() | portalMessage }}`. */
@Pipe({ name: 'portalMessage', pure: false })
export class PortalMessagePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(m: PortalMessage | null | undefined): string {
    if (!m) return '';
    return m.kind === 'text' ? this.i18n.l(m.text) : this.i18n.t(m.key, m.params);
  }
}
