import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoPipe } from '@jsverse/transloco';
import type { TenantDomainInfo } from '@ecms/shared';
import { cleanDomain, domainValidator } from '../forms/eg-validators';
import { AppDatePipe } from '../i18n/pipes';
import { CopyButton } from './copy-button';

/**
 * Domains of one center: status chips, verify/remove actions, add-domain form and CNAME instructions.
 * Presentational — the host page calls the matching API (center settings or platform console).
 */
@Component({
  selector: 'ecms-domain-list',
  imports: [
    ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule, MatTooltipModule,
    TranslocoPipe, AppDatePipe, CopyButton,
  ],
  template: `
    <ul class="domains" data-testid="domain-list">
      @for (d of sorted(); track d.id) {
        <li class="domain" [attr.data-testid]="'domain-' + d.domain">
          <mat-icon class="kind">{{ d.kind === 'custom' ? 'language' : 'link' }}</mat-icon>
          <div class="main">
            <a class="host ltr" [href]="'https://' + d.domain" target="_blank" rel="noopener">{{ d.domain }}</a>
            <div class="meta">
              @if (d.isPrimary) { <span class="badge info">{{ 'domains.primary' | transloco }}</span> }
              <span class="badge muted">{{ (d.kind === 'custom' ? 'domains.custom' : 'domains.subdomain') | transloco }}</span>
              @if (d.verifiedAt) {
                <span class="badge ok"><mat-icon>check_circle</mat-icon>{{ 'domains.verified' | transloco }}</span>
                <span class="muted small">{{ d.verifiedAt | appDate: 'datetime' }}</span>
              } @else {
                <span class="badge warn"><mat-icon>schedule</mat-icon>{{ 'domains.pending' | transloco }}</span>
              }
            </div>
          </div>
          <div class="acts">
            <ecms-copy-button [value]="d.domain" />
            @if (d.kind === 'custom') {
              @if (!d.verifiedAt) {
                <button mat-stroked-button type="button" (click)="verify.emit(d)" [disabled]="busyId() === d.id" [attr.data-testid]="'domain-verify-' + d.id">
                  @if (busyId() === d.id) { <mat-spinner diameter="16" /> } @else { <mat-icon>verified</mat-icon> }
                  {{ 'domains.verify' | transloco }}
                </button>
              }
              <button mat-icon-button type="button" (click)="remove.emit(d)" [disabled]="busyId() === d.id"
                      [matTooltip]="'domains.deleteTitle' | transloco" [attr.aria-label]="'domains.deleteTitle' | transloco"
                      [attr.data-testid]="'domain-delete-' + d.id">
                <mat-icon>delete</mat-icon>
              </button>
            }
          </div>
        </li>
      } @empty {
        <li class="empty muted">{{ 'domains.empty' | transloco }}</li>
      }
    </ul>

    @if (canAdd()) {
      <form class="add" [formGroup]="form" (ngSubmit)="submit()">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>{{ 'domains.add' | transloco }}</mat-label>
          <mat-icon matPrefix>add_link</mat-icon>
          <input matInput formControlName="domain" dir="ltr" class="ltr" [placeholder]="'domains.placeholder' | transloco"
                 autocapitalize="off" spellcheck="false" data-testid="domain-input" />
          @if (form.controls.domain.invalid && form.controls.domain.touched) { <mat-error>{{ 'errors.domain' | transloco }}</mat-error> }
        </mat-form-field>
        <button mat-flat-button type="submit" [disabled]="adding()" data-testid="domain-add">
          @if (adding()) { <mat-spinner diameter="16" /> }
          {{ 'common.add' | transloco }}
        </button>
      </form>

      @if (cnameTarget()) {
        <div class="notice howto">
          <mat-icon>help</mat-icon>
          <div>
            <div class="strong">{{ 'domains.howTo' | transloco }}</div>
            <ol>
              <li>{{ 'domains.step1' | transloco }}
                <span class="target"><code class="ltr">{{ cnameTarget() }}</code><ecms-copy-button [value]="cnameTarget()!" /></span>
              </li>
              <li>{{ 'domains.step2' | transloco }}</li>
            </ol>
          </div>
        </div>
      }
    }
  `,
  styles: `
    .domains { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .domain {
      display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--ecms-outline);
      border-radius: 12px; background: var(--mat-sys-surface);
    }
    .kind { color: var(--mat-sys-primary); }
    .main { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .host { font-weight: 700; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
    .host:hover { text-decoration: underline; }
    .meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .acts { display: flex; align-items: center; gap: 4px; }
    .empty { padding: 16px; text-align: center; border: 1px dashed var(--ecms-outline); border-radius: 12px; }
    .add { display: flex; gap: 8px; align-items: flex-start; margin-block-start: 16px; flex-wrap: wrap; }
    .add mat-form-field { flex: 1 1 260px; }
    .add button { block-size: 52px; }
    .howto { margin-block-start: 12px; }
    .howto ol { margin: 6px 0 0; padding-inline-start: 20px; display: flex; flex-direction: column; gap: 6px; }
    .target { display: inline-flex; align-items: center; gap: 2px; margin-inline-start: 4px; }
    code { background: var(--mat-sys-surface); padding: 2px 8px; border-radius: 6px; font-size: 13px; }
    mat-spinner { display: inline-block; margin-inline-end: 6px; vertical-align: middle; --mat-progress-spinner-active-indicator-color: currentColor; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DomainList {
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
