import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { TID, type TenantDomainInfo } from '@ecms/shared';
import { cleanDomain, domainValidator } from '../forms/eg-validators';
import { AppDatePipe } from '../i18n/pipes';
import { CopyButton } from './copy-button';

/**
 * Domains of one center: status badges, verify/remove actions, add-domain form and CNAME instructions.
 * Presentational — the host page calls the matching API (center settings or platform console).
 */
@Component({
  selector: 'ecms-domain-list',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TuiBadge,
    TuiButtonLoading, TuiStatus, AppDatePipe, CopyButton,
  ],
  template: `
    <ul class="domains" [attr.data-testid]="TID.domains.list">
      @for (d of sorted(); track d.id) {
        <li class="domain" [attr.data-testid]="'domain-' + d.domain">
          <span class="kind" aria-hidden="true"><tui-icon [icon]="d.kind === 'custom' ? '@tui.globe' : '@tui.link'" /></span>
          <div class="main">
            <a class="host" [href]="'https://' + d.domain" target="_blank" rel="noopener"><bdi dir="ltr">{{ d.domain }}</bdi></a>
            <div class="meta">
              @if (d.isPrimary) { <span tuiBadge size="s" appearance="neutral">{{ 'domains.primary' | transloco }}</span> }
              <span class="kind-label">{{ (d.kind === 'custom' ? 'domains.custom' : 'domains.subdomain') | transloco }}</span>
              @if (d.verifiedAt) {
                <span tuiBadge tuiStatus size="s" appearance="positive">{{ 'domains.verified' | transloco }}</span>
                <span class="when">{{ d.verifiedAt | appDate: 'datetime' }}</span>
              } @else {
                <span tuiBadge tuiStatus size="s" appearance="warning">{{ 'domains.pending' | transloco }}</span>
              }
            </div>
          </div>
          <div class="acts">
            <ecms-copy-button [value]="d.domain" />
            @if (d.kind === 'custom') {
              @if (!d.verifiedAt) {
                <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.badge-check" (click)="verify.emit(d)"
                        [loading]="busyId() === d.id" [disabled]="busyId() !== null && busyId() !== d.id"
                        [attr.data-testid]="'domain-verify-' + d.id">{{ 'domains.verify' | transloco }}</button>
              }
              <button tuiIconButton type="button" appearance="secondary-destructive" size="s" iconStart="@tui.trash-2"
                      (click)="remove.emit(d)" [disabled]="busyId() === d.id" [tuiHint]="'domains.deleteTitle' | transloco"
                      [attr.data-testid]="'domain-delete-' + d.id">{{ 'domains.deleteTitle' | transloco }}</button>
            }
          </div>
        </li>
      } @empty {
        <li class="empty">
          <tui-icon icon="@tui.globe" />
          <span>{{ 'domains.empty' | transloco }}</span>
        </li>
      }
    </ul>

    @if (canAdd()) {
      <form class="add" [formGroup]="form" (ngSubmit)="submit()">
        <div class="field">
          <tui-textfield iconStart="@tui.link">
            <label tuiLabel>{{ 'domains.add' | transloco }}</label>
            <input tuiInput formControlName="domain" dir="ltr" class="ltr" [placeholder]="'domains.placeholder' | transloco"
                   autocapitalize="off" autocomplete="off" spellcheck="false" [attr.data-testid]="TID.domains.input" />
          </tui-textfield>
          <tui-error formControlName="domain" />
        </div>
        <button tuiButton type="submit" appearance="secondary" iconStart="@tui.plus" [loading]="adding()" [attr.data-testid]="TID.domains.add">
          {{ 'common.add' | transloco }}
        </button>
      </form>

      @if (cnameTarget()) {
        <div class="notice howto">
          <tui-icon icon="@tui.circle-help" />
          <div>
            <div class="strong">{{ 'domains.howTo' | transloco }}</div>
            <ol>
              <li>{{ 'domains.step1' | transloco }}
                <span class="target"><code dir="ltr">{{ cnameTarget() }}</code><ecms-copy-button [value]="cnameTarget()!" /></span>
              </li>
              <li>{{ 'domains.step2' | transloco }}</li>
            </ol>
          </div>
        </div>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .domains { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .domain {
      display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
    }
    .kind {
      display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 20px; }
    }
    .main { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .host { font-weight: 600; color: var(--ecms-text); text-decoration: none; overflow-wrap: anywhere; }
    .host:hover { color: var(--ecms-link); text-decoration: underline; }
    .meta { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; }
    .kind-label, .when { color: var(--ecms-text-3); font-size: 12px; }
    .acts { display: flex; align-items: center; gap: 6px; flex: none; }
    .empty {
      display: flex; align-items: center; justify-content: center; gap: 8px; padding: 20px 16px; color: var(--ecms-text-2);
      border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m);
      tui-icon { font-size: 20px; color: var(--ecms-text-3); }
    }
    .add { display: flex; gap: 8px; align-items: flex-start; margin-block-start: 16px; flex-wrap: wrap; }
    .add .field { flex: 1 1 260px; }
    .add > button { flex: none; margin-block-start: 4px; }
    .howto { margin-block-start: 12px; }
    .howto ol { margin: 6px 0 0; padding-inline-start: 20px; display: flex; flex-direction: column; gap: 6px; }
    .target { display: inline-flex; align-items: center; gap: 2px; margin-inline-start: 4px; }
    code { background: var(--ecms-surface); padding: 2px 8px; border-radius: 6px; font-size: 13px; }
    @media (max-width: 599.98px) {
      .domain { flex-wrap: wrap; }
      .acts { inline-size: 100%; justify-content: flex-end; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DomainList {
  protected readonly TID = TID;
  readonly domains = input<readonly TenantDomainInfo[]>([]);
  /** id of the domain with a pending verify/delete */
  readonly busyId = input<number | null>(null);
  readonly adding = input(false);
  readonly canAdd = input(true);
  /** CNAME target shown in the instructions (the platform host) */
  readonly cnameTarget = input<string | null>(null);
  readonly add = output<string>();
  readonly verify = output<TenantDomainInfo>();
  readonly remove = output<TenantDomainInfo>();

  readonly sorted = computed(() =>
    [...this.domains()].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.domain.localeCompare(b.domain)),
  );
  readonly form = inject(NonNullableFormBuilder).group({ domain: ['', [domainValidator]] });

  submit() {
    const raw = this.form.controls.domain.value;
    if (!raw.trim() || this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.add.emit(cleanDomain(raw));
  }

  /** Host calls this after a successful add. */
  clear() {
    this.form.reset({ domain: '' });
  }
}
