import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChip, TuiProgress, TuiSegmented, TuiSkeleton, TuiTextarea } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { API, NOTIF_LIMITS, TID, type AnnouncementRequest, type AnnouncementRow } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../../core/i18n/pipes';
import { isolate } from '@ecms/client/notifications/notification-text';
import { CheckChips, type CheckChipOption } from '../../../core/ui/check-chips';
import { ROLE_FIELDS, roleLabel, type RoleRow } from './roles.model';
import { SettingsSection } from './settings-section';
import { UserAvatar } from '../../../shared/ui/user-avatar';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    title: ['', [Validators.required, Validators.maxLength(NOTIF_LIMITS.announcementTitleMax)]],
    body: ['', [Validators.required, Validators.maxLength(NOTIF_LIMITS.announcementBodyMax)]],
    audience: fb.control<'all' | 'roles'>('all'),
    roles: fb.control<string[]>([]),
  });

/**
 * Center settings → «الإعلانات» (permission announcement:send): an owner / admin writes a title and a message for every
 * user or for chosen roles; after a confirm it is sent as an `announcement` notification (the bell, live). Below:
 * the center's past announcements with how many received and read each.
 */
@Component({
  selector: 'ecms-announcements-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChip, TuiError, TuiIcon, TuiInput, TuiLabel, TuiProgress, TuiSegmented,
    TuiSkeleton, TuiTextarea, TuiTextfield, AppDatePipe, NumPipe, CheckChips, SettingsSection, UserAvatar,
  ],
  template: `
    <ecms-settings-section icon="megaphone" [title]="'settings.center.sections.announcements' | transloco"
                           [hint]="'settings.center.hints.announcements' | transloco" [savable]="false">
      <form class="composer" [formGroup]="form" (ngSubmit)="send()">
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.announce.title' | transloco }}</label>
            <input tuiInput formControlName="title" [attr.maxlength]="max.title" autocomplete="off" [attr.data-testid]="TID.notif.announceTitle" />
          </tui-textfield>
          <tui-error formControlName="title" />
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.announce.body' | transloco }}</label>
            <textarea tuiTextarea formControlName="body" [min]="4" [max]="10" [attr.maxlength]="max.body" dir="auto"
                      [attr.data-testid]="TID.notif.announceBody"></textarea>
          </tui-textfield>
          <div class="under">
            <tui-error formControlName="body" />
            <span class="count" [class.near]="bodyLength() > max.body * 0.9">{{ bodyCount() }}</span>
          </div>
        </div>

        <div class="audience" [attr.data-testid]="TID.notif.announceAudience">
          <span class="label" id="announce-audience">{{ 'settings.center.announce.audience' | transloco }}</span>
          <tui-segmented size="s" aria-labelledby="announce-audience">
            <label><input type="radio" formControlName="audience" value="all" data-testid="announce-audience-all" />
              <tui-icon icon="@tui.users" />{{ 'settings.center.announce.all' | transloco }}</label>
            @if (roleOptions().length) {
              <label><input type="radio" formControlName="audience" value="roles" data-testid="announce-audience-roles" />
                <tui-icon icon="@tui.shield-user" />{{ 'settings.center.announce.roles' | transloco }}</label>
            }
          </tui-segmented>
          @if (audience() === 'roles') {
            <ecms-check-chips formControlName="roles" [options]="roleOptions()" [label]="'settings.center.announce.rolesLabel' | transloco"
                              testIdPrefix="announce-role-" />
            @if (rolesMissing()) { <span class="error">{{ 'settings.center.announce.pickRole' | transloco }}</span> }
          }
        </div>

        <div class="send-row">
          <button tuiButton type="submit" appearance="accent" iconStart="@tui.send-horizontal" class="send" [loading]="sending()"
                  [attr.data-testid]="TID.notif.announceSend">{{ 'settings.center.announce.send' | transloco }}</button>
        </div>
      </form>

      <h3 class="hist-title">{{ 'settings.center.announce.history' | transloco }}</h3>
      <div class="history" role="list" [attr.data-testid]="TID.notif.announceHistory" [attr.aria-busy]="loading()">
        @if (loading() && !history().length) {
          @for (i of skeleton; track i) {
            <div class="hist" role="listitem">
              <span [tuiSkeleton]="true" class="hist-name">اجتماع أولياء الأمور يوم الخميس</span>
              <span [tuiSkeleton]="true">يبدأ الاجتماع في الخامسة مساءً بالقاعة الكبرى.</span>
            </div>
          }
        }
        @for (a of history(); track a.id) {
          <article class="hist" role="listitem" [attr.data-testid]="'announce-row-' + a.id">
            <header class="hist-head">
              <bdi class="hist-name">{{ a.title }}</bdi>
              <span class="when">{{ a.createdAt | appDate: 'datetime' }}</span>
            </header>
            <p class="hist-body"><bdi>{{ a.body }}</bdi></p>
            <div class="hist-meta">
              <span tuiChip size="xs" appearance="neutral" class="aud"><tui-icon [icon]="audienceIcon(a)" />{{ audienceLabel(a) }}</span>
              @if (a.actorName) {
                <span class="sender"><ecms-user-avatar size="xs" [name]="a.actorName" [src]="a.actorAvatar" />{{ 'settings.center.announce.sender' | transloco: { name: isolate(a.actorName) } }}</span>
              }
              <span class="reads">
                <span>{{ 'settings.center.announce.read' | transloco: { n: (a.read | num) } }}</span>
                <span aria-hidden="true">/</span>
                <span>{{ 'settings.center.announce.recipients' | transloco: { n: (a.recipients | num) } }}</span>
              </span>
              <progress tuiProgressBar size="xs" class="bar" [max]="a.recipients || 1" [value]="a.read" aria-hidden="true"></progress>
            </div>
          </article>
        } @empty {
          @if (!loading()) {
            <div class="empty-hint"><tui-icon icon="@tui.megaphone-off" /><span>{{ 'settings.center.announce.historyEmpty' | transloco }}</span></div>
          }
        }
      </div>
    </ecms-settings-section>
  `,
  styles: `
    .composer { display: flex; flex-direction: column; gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 4px; }
    .under { display: flex; align-items: flex-start; gap: 8px; }
    .under tui-error { flex: 1; }
    .count { margin-inline-start: auto; color: var(--ecms-text-3); font: var(--ecms-font-caption); font-variant-numeric: tabular-nums; direction: ltr; }
    .count.near { color: var(--ecms-warn); }
    .audience { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
    .label { font: var(--ecms-font-label); }
    tui-segmented tui-icon { font-size: 16px; }
    .error { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .send-row { display: flex; justify-content: flex-end; }
    .send::before { transform: scaleX(var(--tui-inline, 1)); }
    .hist-title { font: var(--ecms-font-subheading); font-weight: 600; margin: 24px 0 8px; }
    .history { display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .hist { display: flex; flex-direction: column; gap: 6px; padding: 12px 16px; border-block-end: 1px solid var(--ecms-border); }
    .hist:last-child { border-block-end: 0; }
    .hist-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; }
    .hist-name { font-weight: 600; flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
    .when { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .hist-body { margin: 0; color: var(--ecms-text-2); white-space: pre-line; overflow-wrap: anywhere; }
    .hist-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .sender { display: inline-flex; align-items: center; gap: 6px; }
    .aud { gap: 4px; }
    .aud tui-icon { font-size: 14px; }
    .reads { display: inline-flex; gap: 4px; }
    .bar { inline-size: 96px; color: var(--ecms-ink); }
    .history .empty-hint { border: 0; }
    @media (max-width: 599.98px) {
      .audience tui-segmented { inline-size: 100%; }
      .audience tui-segmented > label { flex: 1; }
      .send-row .send { inline-size: 100%; }
      .hist { padding: 12px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnnouncementsSection {
  protected readonly TID = TID;
  protected readonly max = { title: NOTIF_LIMITS.announcementTitleMax, body: NOTIF_LIMITS.announcementBodyMax };
  protected readonly skeleton = [1, 2];
  /** a person's name inside a sentence of the other language keeps its own direction */
  protected readonly isolate = isolate;
  private http = inject(HttpClient);
  private models = inject(ModelApi);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly roles = signal<RoleRow[]>([]);
  readonly history = signal<AnnouncementRow[]>([]);
  readonly loading = signal(false);
  readonly sending = signal(false);
  readonly submitted = signal(false);

  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  readonly audience = computed(() => this.value().audience ?? 'all');
  readonly bodyLength = computed(() => (this.value().body ?? '').length);
  readonly bodyCount = computed(() => `${this.bodyLength()} / ${this.max.body}`);
  readonly rolesMissing = computed(() => this.submitted() && this.audience() === 'roles' && !(this.value().roles ?? []).length);
  readonly roleOptions = computed<CheckChipOption<string>[]>(() => this.roles().map((r) => ({ value: r.key, label: this.i18n.l(roleLabel(r)) })));

  constructor() {
    void this.load();
  }

  async load() {
    this.loading.set(true);
    const [roles, history] = await Promise.allSettled([
      firstValueFrom(this.models.search<Omit<RoleRow, 'id'>>('role', { fields: ROLE_FIELDS, limit: 200 })),
      firstValueFrom(this.http.get<AnnouncementRow[] | { items: AnnouncementRow[] }>(API.announcements.list)),
    ]);
    // without the roles (no permission to read them) the audience is «all users» only
    if (roles.status === 'fulfilled') this.roles.set(roles.value.records);
    if (history.status === 'fulfilled') this.history.set(Array.isArray(history.value) ? history.value : (history.value?.items ?? []));
    else this.toast.error(history.reason);
    this.loading.set(false);
  }

  audienceIcon(a: AnnouncementRow): string {
    return 'all' in a.audience ? '@tui.users' : '@tui.shield-user';
  }

  audienceLabel(a: AnnouncementRow): string {
    if ('all' in a.audience) return this.i18n.t('settings.center.announce.toAll');
    const names = new Map(this.roles().map((r) => [r.key, this.i18n.l(roleLabel(r))]));
    return a.audience.roles.map((k) => names.get(k) ?? k).join('، ');
  }

  async send() {
    this.submitted.set(true);
    if (this.form.invalid || this.rolesMissing()) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const request: AnnouncementRequest = {
      title: v.title.trim(),
      body: v.body.trim(),
      audience: v.audience === 'roles' ? { roles: v.roles } : { all: true },
    };
    const message = v.audience === 'roles'
      ? this.i18n.t('settings.center.announce.confirmRoles', { roles: this.audienceLabel({ audience: request.audience } as AnnouncementRow) })
      : this.i18n.t('settings.center.announce.confirmAll');
    const ok = await this.confirm.ask({ title: this.i18n.t('settings.center.announce.confirmTitle'), message, icon: 'megaphone', confirmText: this.i18n.t('settings.center.announce.send') });
    if (!ok) return;
    this.sending.set(true);
    try {
      const row = await firstValueFrom(this.http.post<AnnouncementRow>(API.announcements.create, request));
      if (row?.id) this.history.update((list) => [row, ...list.filter((x) => x.id !== row.id)]);
      this.form.reset({ title: '', body: '', audience: 'all', roles: [] });
      this.submitted.set(false);
      this.toast.success(this.i18n.t('settings.center.announce.sent'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.sending.set(false);
    }
  }
}
