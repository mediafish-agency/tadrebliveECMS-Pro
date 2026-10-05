import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCell, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TuiTitle } from '@taiga-ui/core';
import { TuiAvatar, TuiBadge, TuiButtonLoading, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { LMS_LIMITS, TID, type LmsAccountCandidate, type LmsLookupResult, type LmsStudentLms } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { LmsRowActions } from './lms-actions';
import { LmsApi } from './lms-api';

export interface ResolveAccountData {
  studentId: number;
  studentName: string | null;
  /** the account number in use now (manual or auto), to mark it */
  current: string | null;
}

/** «بحث في المنصة»: resolves to the student's LMS data after an account was chosen, or null. */
export function openResolveAccount(dialogs: EcmsDialogs, label: string, data: ResolveAccountData): Promise<LmsStudentLms | null> {
  return dialogs.open<LmsStudentLms, ResolveAccountData>(ResolveAccountDialog, { data, label, size: 'm' });
}

/**
 * «بحث في المنصة»: get_accounts_by_user by the student's mobile then the guardian's (or a phone / email typed here);
 * nothing is stored until «استخدام هذا الحساب» saves it as the student's «رقم حساب المنصة». The national ID
 * comparison is shown per candidate (مطابق / مختلف).
 */
@Component({
  selector: 'ecms-resolve-account-dialog',
  imports: [
    FormsModule, TranslocoDirective, TuiAvatar, TuiBadge, TuiButton, TuiButtonLoading, TuiCell, TuiIcon, TuiInput, TuiLabel, TuiSkeleton, TuiStatus,
    TuiTextfield, TuiTitle, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('lms')],
  template: `
    <div class="resolve" *transloco="let t" [attr.data-testid]="TID.lms.resolve.dialog">
      @if (data.studentName) { <p class="who"><tui-icon icon="@tui.graduation-cap" /><bdi>{{ data.studentName }}</bdi></p> }

      <div class="search-row" role="search">
        <tui-textfield class="grow">
          <label tuiLabel for="lms-resolve-identifier">{{ t('lms.resolve.identifier') }}</label>
          <input tuiInput id="lms-resolve-identifier" dir="ltr" class="ltr" autocomplete="off" [maxlength]="max"
                 [ngModel]="identifier()" (ngModelChange)="identifier.set($event)" (keydown.enter)="search()"
                 [attr.data-testid]="TID.lms.resolve.identifier" />
        </tui-textfield>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.search" [loading]="searching()" (click)="search()"
                [attr.data-testid]="TID.lms.resolve.search">
          {{ t('lms.resolve.search') }}
        </button>
      </div>
      <small class="field-hint">{{ t('lms.resolve.identifierHint') }}</small>

      @if (result(); as r) {
        @if (namesHidden()) { <p class="hidden-note"><tui-icon icon="@tui.eye-off" />{{ t('lms.resolve.namesHidden') }}</p> }
        @if (r.searched.length) {
          <ul class="searched">
            @for (s of r.searched; track $index) {
              <li><tui-icon [icon]="s.found ? '@tui.circle-check' : '@tui.circle-dashed'" [class.found]="s.found" />
                {{ t('lms.resolve.by.' + s.matchedBy) }}: <bdi dir="ltr" class="ident">{{ s.identifier | login }}</bdi>
                <span class="count">— {{ s.found ? t('lms.resolve.found', { count: (s.found | num) }) : t('lms.resolve.notFound') }}</span>
              </li>
            }
          </ul>
        }
      }

      <div class="list" [attr.aria-busy]="searching()">
        @if (searching() && !result()) {
          @for (i of [1, 2]; track i) { <div class="sk"><span [tuiSkeleton]="true">— — — — — — — —</span><span [tuiSkeleton]="true">— — — —</span></div> }
        } @else if (result(); as r) {
          @for (c of r.candidates; track c.accountNumber) {
            <div tuiCell class="cand" [class.current]="c.accountNumber === data.current" [attr.data-testid]="TID.lms.resolve.candidate(c.accountNumber)">
              <span tuiAvatar="@tui.user-round" size="s" class="av" aria-hidden="true"></span>
              <span tuiTitle>
                @if (c.displayName) {
                  <bdi class="name">{{ c.displayName }}</bdi>
                } @else {
                  <bdi dir="ltr" class="name num">{{ c.accountNumber }}</bdi>
                }
                <span tuiSubtitle class="meta">
                  @if (c.displayName) { <bdi dir="ltr" class="acc">{{ c.accountNumber }}</bdi> }
                  @if (c.educationGrade) { <bdi>{{ c.educationGrade }}</bdi> }
                  <span>{{ t('lms.resolve.by.' + c.matchedBy) }}</span>
                </span>
                <span class="badges">
                  @if (c.nidMatch === true) { <span tuiBadge tuiStatus size="s" appearance="positive">{{ t('lms.resolve.nidMatch') }}</span> }
                  @if (c.nidMatch === false) { <span tuiBadge tuiStatus size="s" appearance="negative">{{ t('lms.resolve.nidMismatch') }}</span> }
                  @if (c.accountNumber === data.current) { <span tuiBadge size="s" appearance="neutral">{{ t('lms.resolve.inUse') }}</span> }
                </span>
              </span>
              <button tuiButton type="button" size="s" [appearance]="c.accountNumber === recommended() ? 'accent' : 'secondary'" [loading]="saving() === c.accountNumber"
                      [disabled]="!!saving()" (click)="use(c)" [attr.data-testid]="TID.lms.resolve.use(c.accountNumber)">{{ t('lms.resolve.use') }}</button>
            </div>
          } @empty {
            <div class="empty">
              <span class="empty-ico" aria-hidden="true"><tui-icon icon="@tui.user-x" /></span>
              <span>{{ t('lms.resolve.none') }}</span>
            </div>
          }
        }
      </div>

      <footer class="actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="!!saving()" (click)="ctx.dismiss()">{{ t('lms.common.close') }}</button>
      </footer>
    </div>
  `,
  styles: `
    .resolve { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    .who { margin: 0; display: flex; align-items: center; gap: var(--ecms-space-2); font-weight: 500; tui-icon { color: var(--ecms-text-3); font-size: 18px; } }
    .search-row { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .grow { flex: 1; min-inline-size: 0; }
    .field-hint { margin-block-start: -6px; }
    .searched { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; font: var(--ecms-font-caption); color: var(--ecms-text-2);
      li { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
      tui-icon { font-size: 14px; color: var(--ecms-text-3); } tui-icon.found { color: var(--ecms-ok); }
      .ident { font-variant-numeric: tabular-nums; color: var(--ecms-text); } }
    .list { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .cand { border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); padding: 10px 12px; align-items: center; }
    .cand.current { border-color: var(--ecms-ink); }
    .av { background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    /* as wide as its text, on the start edge (an English name in the Arabic UI) */
    .name { align-self: flex-start; font-weight: 600; overflow-wrap: anywhere; }
    .meta { display: flex; flex-wrap: wrap; gap: 4px 10px; }
    .acc { font-variant-numeric: tabular-nums; color: var(--ecms-text); font-weight: 500; }
    .num { font-variant-numeric: tabular-nums; }
    .hidden-note { margin: 0; display: flex; align-items: center; gap: 6px; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 14px; color: var(--ecms-text-3); } }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-block-start: 4px; }
    .badges:empty { display: none; }
    .sk { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .empty { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-4); color: var(--ecms-text-2);
      border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .empty-ico { display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m); flex: none;
      background: var(--ecms-surface-2); color: var(--ecms-text-3); tui-icon { font-size: 18px; } }
    .actions { display: flex; justify-content: flex-end; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .cand { flex-wrap: wrap; button { inline-size: 100%; } }
      .actions button { flex: 1; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResolveAccountDialog {
  protected readonly ctx = dialogContext<ResolveAccountData, LmsStudentLms>();
  protected readonly data = this.ctx.data;
  protected readonly TID = TID;
  protected readonly max = LMS_LIMITS.lookupIdentifierMax;
  private api = inject(LmsApi);
  private toast = inject(Toast);
  private actions = inject(LmsRowActions);

  readonly identifier = signal('');
  readonly searching = signal(false);
  readonly result = signal<LmsLookupResult | null>(null);
  /** the account number being saved */
  readonly saving = signal<string | null>(null);
  /** an identifier search shows account numbers and the national-ID match only (no names, no grades) */
  readonly namesHidden = computed(() => (this.result()?.candidates ?? []).some((c) => c.matchedBy === 'identifier' && !c.displayName));
  /** the one CTA: the only candidate, or the only one whose national ID matches */
  readonly recommended = computed(() => {
    const list = this.result()?.candidates ?? [];
    const nid = list.filter((c) => c.nidMatch === true);
    if (nid.length === 1) return nid[0]!.accountNumber;
    return list.length === 1 && list[0]!.nidMatch !== false ? list[0]!.accountNumber : null;
  });

  constructor() {
    void this.search();
  }

  async search(): Promise<void> {
    if (this.searching()) return;
    const identifier = this.identifier().trim();
    this.searching.set(true);
    try {
      this.result.set(await firstValueFrom(this.api.lookup(this.data.studentId, identifier ? { identifier } : {})));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.searching.set(false);
    }
  }

  /** «استخدام هذا الحساب»: saved as the student's «رقم حساب المنصة» (another student's number asks first). */
  async use(c: LmsAccountCandidate): Promise<void> {
    this.saving.set(c.accountNumber);
    this.ctx.busy(true);
    try {
      const r = await this.actions.setAccount(this.data.studentId, c.accountNumber);
      this.ctx.busy(false);
      if (r) this.ctx.close(r);
    } finally {
      this.saving.set(null);
      this.ctx.busy(false);
    }
  }
}
