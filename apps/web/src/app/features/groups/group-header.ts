import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiAvatar, TuiButtonLoading, TuiProgress, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, groupModel } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { cardsUrl } from '../pos/cards/card-layout';
import { openEnrollStudents } from './enroll-students.dialog';
import { GroupFormState } from './group-form.state';
import { GroupsApi, m2o, seatsInfo } from './groups-api';

const STATE_OPTIONS = groupModel.fields['state']?.options ?? [];

/**
 * Group header: name, code, state, seats «18/25» and the actions «تسجيل طلاب» / «توليد الحصص» / «طباعة بطاقات الطلاب»
 * (student:read: the cards of the group's members, in a new tab).
 */
@Component({
  selector: 'ecms-group-header',
  imports: [TuiAvatar, TuiButton, TuiButtonLoading, TuiIcon, TuiProgress, TuiSkeleton, TranslocoDirective, StatusBadge, ...I18N_PIPES],
  template: `
    <div class="header" *transloco="let t" [attr.data-testid]="TID.group.header">
      <div class="identity">
        <span tuiAvatar="@tui.users" size="l" class="swatch" [round]="false" [class.tinted]="!!color()"
              [style.--swatch]="color()" aria-hidden="true"></span>
        <div class="names">
          <h2 class="name" [tuiSkeleton]="loading()">{{ name() || (state.groupId() ? '—' : t('groups.header.newTitle')) }}</h2>
          <div class="sub">
            @if (code()) { <bdi dir="ltr" class="code num">{{ code() }}</bdi> }
            @if (stateValue()) { <ecms-status-badge [value]="stateValue()" [options]="stateOptions" /> }
            @if (subject()) { <span class="meta"><tui-icon icon="@tui.book-open" aria-hidden="true" />{{ subject() }}</span> }
            @if (teacher()) { <span class="meta"><tui-icon icon="@tui.user" aria-hidden="true" />{{ teacher() }}</span> }
          </div>
        </div>
      </div>
      @if (state.groupId()) {
        <div class="side">
          @if (seats(); as s) {
            <div class="seats" [class.full]="s.full" [attr.aria-label]="t('groups.header.seats')">
              <div class="seats-row">
                <tui-icon icon="@tui.armchair" aria-hidden="true" />
                <bdi dir="ltr" class="num"><strong>{{ s.enrolled | num }}</strong>/{{ s.capacity | num }}</bdi>
                <span class="seats-k">{{ t('groups.header.seats') }}</span>
              </div>
              @if (s.capacity > 0) { <progress tuiProgressBar size="xs" [max]="s.capacity" [value]="s.enrolled"></progress> }
            </div>
          }
          <div class="actions">
            <button tuiButton appearance="secondary" type="button" iconStart="@tui.calendar-sync" [loading]="generating()"
                    (click)="generate()" [attr.data-testid]="TID.group.generateSessions">
              {{ t('groups.header.generate') }}
            </button>
            <button tuiButton appearance="secondary" type="button" iconStart="@tui.user-plus" (click)="enroll()" [disabled]="!canEnroll()"
                    [attr.data-testid]="TID.group.enroll">
              {{ t('groups.header.enroll') }}
            </button>
            @if (cardsLink(); as href) {
              <a tuiButton appearance="secondary" iconStart="@tui.id-card" [href]="href" target="_blank" rel="noopener"
                 [attr.data-testid]="TID.cards.printGroup">
                {{ t('groups.header.printCards') }}
              </a>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-4); }
    .identity { display: flex; align-items: center; gap: var(--ecms-space-3); min-inline-size: 0; flex: 1 1 280px; }
    .swatch { flex: none; background: var(--ecms-ink); color: var(--ecms-on-ink); border-radius: var(--ecms-radius-l); }
    .swatch.tinted { background: color-mix(in srgb, var(--swatch) 18%, var(--ecms-surface)); color: var(--swatch);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--swatch) 35%, transparent); }
    .names { min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .name { margin: 0; font: var(--tui-typography-heading-h5); font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
    .sub { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); color: var(--ecms-text-2); }
    .code {
      font: var(--tui-typography-ui-s); font-weight: 500; letter-spacing: 0.04em; padding: 1px 8px; border-radius: 6px;
      background: var(--ecms-surface-2); color: var(--ecms-text-2);
    }
    .meta { display: inline-flex; align-items: center; gap: 4px; font: var(--tui-typography-body-s); tui-icon { font-size: 18px; color: var(--ecms-text-3); } }
    .side { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .seats {
      display: flex; flex-direction: column; gap: 6px; min-inline-size: 150px; padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      progress { inline-size: 100%; color: var(--ecms-ok); }
      &.full progress { color: var(--ecms-bad); }
      &.full strong { color: var(--ecms-bad); }
    }
    .seats-row { display: flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums;
      tui-icon { font-size: 22px; color: var(--ecms-text-3); } strong { font-size: 16px; } }
    .seats-k { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .side, .seats, .actions { inline-size: 100%; }
      /* side by side when both labels fit, otherwise one full-width row each: a label is never clipped */
      .actions button { flex: 1 1 auto; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupHeader {
  private store = inject(FormStore);
  private dialogs = inject(EcmsDialogs);
  private groups = inject(GroupsApi);
  private toast = inject(Toast);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  protected state = inject(GroupFormState);
  protected readonly TID = TID;
  protected readonly stateOptions = STATE_OPTIONS;
  readonly generating = signal(false);

  private readonly record = computed(() => this.store.record());
  protected readonly loading = computed(() => this.store.loading() && !this.record());
  /** live form value first, so a new group's header follows what is typed */
  protected readonly name = computed(() => String(this.store.values()['name'] ?? this.record()?.['name'] ?? '').trim());
  protected readonly code = computed(() => String(this.record()?.['code'] ?? ''));
  protected readonly color = computed(() => (this.record()?.['color'] as string | undefined) || null);
  protected readonly stateValue = computed(() => (this.record()?.['state'] as string | undefined) ?? null);
  protected readonly subject = computed(() => m2o(this.record()?.['subjectId'])?.display ?? null);
  protected readonly teacher = computed(() => m2o(this.record()?.['teacherId'])?.display ?? null);
  protected readonly seats = computed(() => (this.record() ? seatsInfo(this.record()!) : null));
  protected readonly canEnroll = computed(() => this.auth.can('enrollment:create'));
  /** «طباعة بطاقات الطلاب»: the cards page of the group's members (student:read) */
  protected readonly cardsLink = computed(() => {
    const id = this.state.groupId();
    return id && this.auth.can('student:read') ? cardsUrl({ groupId: id }) : null;
  });

  enroll() {
    const id = this.state.groupId();
    if (!id) return;
    void openEnrollStudents(this.dialogs, this.i18n.t('groups.enroll.title'), {
      groupId: id,
      groupName: this.name() || null,
      defaultPlan: m2o(this.record()?.['defaultPlanId']),
      seatsLeft: this.seats()?.free ?? null,
    }).then((changed) => {
      if (!changed) return;
      this.state.refresh();
      void this.store.reload();
    });
  }

  generate() {
    const id = this.state.groupId();
    if (!id || this.generating()) return;
    this.generating.set(true);
    this.groups.generateSessions(id).subscribe({
      next: (r) => {
        this.generating.set(false);
        this.toast.success(r.created === null ? this.i18n.t('groups.sessions.generated') : this.i18n.t('groups.sessions.generatedN', { n: r.created }));
        this.state.refresh();
      },
      error: (e) => {
        this.generating.set(false);
        this.toast.error(e);
      },
    });
  }
}
