import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { M2O } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../../core/ui/dialogs';
import { ListView } from '../../../engine/list/list-view';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { auditActionLabel, detailRows, type DetailRow } from './audit-details';

interface AuditRow {
  id: number;
  at: string | null;
  adminId: M2O | null;
  action: string | null;
  tenantId: M2O | null;
  ip?: string | null;
  details?: unknown;
}

/** One audit entry: who, when, what, which center, and its details (never personal data by design of platform_audit). */
@Component({
  selector: 'ecms-audit-dialog',
  imports: [TranslocoPipe, TuiButton, ...I18N_PIPES],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl class="kv" [attr.data-testid]="TID.auditDetails">
      <dt>{{ 'platform.audit.at' | transloco }}</dt><dd class="num">{{ ctx.data.row.at | appDate: 'datetime' }}</dd>
      <dt>{{ 'platform.audit.by' | transloco }}</dt><dd><bdi>{{ ctx.data.row.adminId?.display ?? ('platform.audit.system' | transloco) }}</bdi></dd>
      <dt>{{ 'platform.audit.action' | transloco }}</dt>
      <dd class="action">
        @if (actionLabel(ctx.data.row.action); as l) { <span>{{ l | l }}</span> }
        <bdi dir="ltr" class="mono code">{{ ctx.data.row.action }}</bdi>
      </dd>
      @if (ctx.data.row.tenantId) { <dt>{{ 'platform.audit.center' | transloco }}</dt><dd><bdi>{{ ctx.data.row.tenantId.display }}</bdi></dd> }
      @if (ctx.data.row.ip) { <dt>IP</dt><dd><bdi dir="ltr" class="mono">{{ ctx.data.row.ip }}</bdi></dd> }
    </dl>
    @if (ctx.data.details.length) {
      <h3 class="sub">{{ 'platform.audit.details' | transloco }}</h3>
      <table class="simple details">
        <tbody>
          @for (d of ctx.data.details; track d.key) {
            <tr><th scope="row"><bdi dir="ltr" class="mono">{{ d.key }}</bdi></th><td><bdi dir="auto" class="mono">{{ d.value }}</bdi></td></tr>
          }
        </tbody>
      </table>
    }
    <div class="dialog-actions"><button tuiButton type="button" appearance="secondary" (click)="ctx.close()">{{ 'common.close' | transloco }}</button></div>
  `,
  styles: `
    .sub { margin: var(--ecms-space-4) 0 var(--ecms-space-2); font: var(--ecms-font-subheading); font-weight: 600; }
    .details th { inline-size: 40%; font-weight: 500; }
    .details td, .details th { overflow-wrap: anywhere; }
    .action { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--ecms-space-2); }
    .action .code { color: var(--ecms-text-3); font-size: 12px; font-weight: 400; }
  `,
})
export class AuditDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<{ row: AuditRow; details: DetailRow[] }, void>();
  protected readonly actionLabel = auditActionLabel;
}

/**
 * /admin/audit «سجل العمليات» (platform_audit, docs/SAAS-DESIGN.md §5.6): the read-only engine list (filters, group
 * by day / admin / action / center, export); a row opens its details.
 */
@Component({
  selector: 'ecms-audit-page',
  imports: [ListView],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ecms-list-view model="platform-audit" (rowOpen)="open($event)" />`,
})
export class AuditPage {
  private dialogs = inject(EcmsDialogs);
  private models = inject(ModelApi);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);

  protected async open(row: Record<string, unknown> & { id: number }): Promise<void> {
    // the list row has the list's columns only: read the whole entry (details, IP)
    const full = await firstValueFrom(this.models.get<Omit<AuditRow, 'id'>>('platform-audit', row.id)).catch(() => null);
    const r = (full ?? row) as unknown as AuditRow;
    await this.dialogs.open(AuditDialog, {
      label: this.i18n.t('platform.audit.entry'), size: 'm', destroyRef: this.destroyRef, data: { row: r, details: detailRows(r.details) },
    });
  }
}
