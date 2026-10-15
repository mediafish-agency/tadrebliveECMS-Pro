import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { WA_TID } from '@ecms/shared';
import { EmptyState } from '../../../shared/ui/empty-state';

/**
 * OWNER: W1 (web: settings + send). /settings/center/whatsapp-business «واتساب للأعمال» — an extra section
 * (extra-sections.ts `whatsapp-business`): canManageWhatsApp (admin, owner; never a teacher-limited user), only once the
 * platform made WhatsApp Business available (AppContext.whatsapp()). W1 builds: the credentials (test-then-seal, the
 * write-only token / App Secret), the webhook (auto setup, the URL + verify token for manual setup, «تم التحقق»), «تسجيل
 * الرقم», the processor notice (WHATSAPP_PROCESSOR_NOTICE, the OWNER accepts it), «تفعيل», the templates and their
 * statuses, the automatic sends and their delays, the inbox switch, read receipts, the daily cap and today's count, the
 * pause reason. Lazy-only routes: WA_PATHS (whatsapp.ts). wa-0's placeholder («قريبًا») until then.
 */
@Component({
  selector: 'ecms-whatsapp-business-section',
  imports: [TranslocoPipe, EmptyState],
  template: `
    <div [attr.data-testid]="TID.section">
      <ecms-empty-state icon="message-circle-more" [title]="'common.comingSoonTitle' | transloco" [message]="'common.comingSoon' | transloco" />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WhatsappBusinessSection {
  protected readonly TID = WA_TID;
}
