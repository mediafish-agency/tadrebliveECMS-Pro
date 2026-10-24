import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { PORTAL_LIMITS, TID, type PortalLinkKind } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { AppDatePipe, DeviceLabelPipe, LabelPipe, NumPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PortalBlockDialog, type BlockDialogData } from './block.dialog';
import { PortalContactDialog, type ContactDialogData } from './contact.dialog';
import { PortalEraseDialog, type EraseDialogData } from './erase.dialog';
import { PortalLoginLinkDialog, type LoginLinkDialogData } from './login-link.dialog';
import { PORTAL_ADMIN_SCOPE } from './portal-admin.scope';
import { eraseDefaults, loginLinkView, maskedPhone, relationLabel, type PhoneRow, type SessionGroup } from './student-portal.model';
import { StudentPortalStore } from './student-portal.store';

const VIA_ICON: Readonly<Record<PortalLinkKind, string>> = { guardian: '@tui.user-round', student: '@tui.graduation-cap', contact: '@tui.user-round-plus' };
const STATE_APPEARANCE = { eligible: 'positive', blocked: 'negative', ineligible: 'neutral' } as const;

/**
 * OWNER: W7 (Phase 4). The student page's «البوابة» tab — a form extension (features/form-extensions.ts `portal`), shown
 * only while the portal is switched on and for portal:access (the front desk «السكرتير» and «مدير المركز»; never a
 * teacher-limited user):
 *  - who can sign in: the guardian's number, the student's own (when the center allows it), the second guardians
 *    «رقم محمول إضافي» — MASKED — each with whether it sees the student now and why not, its last sign-in;
 *  - «إضافة رقم محمول إضافي» (≤ 4) and «إزالة»; «منع الوصول» / «إلغاء المنع» per number;
 *  - «إرسال رابط الدخول»: a one-time link (24 h) as an ABSOLUTE URL — QR, copy, and the existing wa.me flow;
 *  - the live sessions of the student's numbers, «تسجيل الخروج» per number and «تسجيل الخروج من جميع الأجهزة»;
 *  - «حذف بيانات البوابة لهذا الرقم» in a number's menu, for portal:manage only (erase.dialog.ts).
 * The «إعدادات البوابة» link is for portal:manage (the panel's `canManage`), inside the staff app (a router link).
 */
@Component({
  selector: 'ecms-student-portal-panel',
  imports: [
    RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiDataList, TuiDropdown, TuiHint, TuiIcon, TuiSkeleton, TuiStatus,
    AppDatePipe, DeviceLabelPipe, LabelPipe, NumPipe,
  ],
  providers: [StudentPortalStore, PORTAL_ADMIN_SCOPE],
  template: `
    <div class="panel" [attr.data-testid]="TID.portalAdmin.panel">
      <div class="toolbar">
        <div class="heads">
          <h3 class="pane-title">{{ 'portalAdmin.panel.title' | transloco }}</h3>
          <p class="sub">{{ 'portalAdmin.panel.hint' | transloco }}</p>
        </div>
        <div class="tools">
          @if (access()?.canManage) {
            <a tuiButton appearance="flat" size="s" iconStart="@tui.settings" routerLink="/settings/center/portal">{{ 'portalAdmin.panel.settings' | transloco }}</a>
          }
          <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="reload()" [disabled]="store.loading()"
                  [tuiHint]="'portalAdmin.panel.refresh' | transloco">{{ 'portalAdmin.panel.refresh' | transloco }}</button>
        </div>
      </div>

      @if (access() && !access()!.otpAvailable) {
        <div class="notice warn" role="status"><tui-icon icon="@tui.message-square-off" /><span>{{ 'portalAdmin.panel.otpOff' | transloco }}</span></div>
      }
      @if (store.loadFailed() && !access()) {
        <div class="notice bad" role="alert">
          <tui-icon icon="@tui.cloud-off" />
          <span class="grow">{{ 'portalAdmin.panel.loadError' | transloco }}</span>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="reload()">{{ 'portalAdmin.panel.retry' | transloco }}</button>
        </div>
      }

      @if (!access() && store.loading()) {
        <ul class="phones" aria-hidden="true">
          @for (i of [0, 1]; track i) {
            <li class="phone"><span class="ph-ico" [tuiSkeleton]="true"></span><span class="grow" [tuiSkeleton]="true">010****0000 — رقم محمول ولي الأمر</span></li>
          }
        </ul>
      }

      @if (access(); as a) {
        @if (rows().length) {
          <ul class="phones">
            @for (r of rows(); track r.index) {
              @let state = r.block ? 'blocked' : r.eligible ? 'eligible' : 'ineligible';
              <li class="phone" [attr.data-state]="state" [attr.data-testid]="TID.portalAdmin.phoneRow(r.index)">
                <span class="ph-ico" [attr.data-via]="r.via" aria-hidden="true"><tui-icon [icon]="viaIcon[r.via]" /></span>
                <div class="ph-text">
                  <div class="ph-line">
                    <bdi dir="ltr" class="num">{{ masked(r.phone) }}</bdi>
                    <span tuiBadge tuiStatus size="s" [appearance]="stateAppearance[state]">{{ 'portalAdmin.panel.state.' + state | transloco }}</span>
                  </div>
                  <div class="ph-meta">
                    <span>{{ 'portalAdmin.panel.via.' + r.via | transloco }}@if (relation(r.relation); as rel) { ({{ rel | l }})}</span>
                    @if (r.identity; as id) {
                      @if (id.status === 'disabled') {
                        <span class="bad">{{ 'portalAdmin.panel.disabledIdentity' | transloco }}</span>
                      } @else if (id.lastLoginAt) {
                        <span>{{ 'portalAdmin.panel.lastLogin' | transloco: { at: (id.lastLoginAt | appDate: 'datetime') } }}</span>
                      }
                      @if (id.sessions) { <span>{{ 'portalAdmin.panel.devices' | transloco: { n: (id.sessions | num) } }}</span> }
                    } @else {
                      <span class="muted">{{ 'portalAdmin.panel.neverLoggedIn' | transloco }}</span>
                    }
                  </div>
                  @if (r.reason; as why) {
                    <p class="ph-reason" [class.bad]="why === 'blocked'">
                      <tui-icon [icon]="why === 'blocked' ? '@tui.ban' : '@tui.info'" />
                      <span>
                        {{ 'portalAdmin.panel.reason.' + why | transloco }}
                        @if (r.block; as b) {
                          <span class="block-meta">{{ 'portalAdmin.panel.blockedAt' | transloco: { at: (b.at | appDate) } }}@if (b.reason) {، {{ 'portalAdmin.panel.blockedReason' | transloco: { reason: b.reason } }}}</span>
                        }
                      </span>
                    </p>
                  }
                </div>
                <div class="ph-actions">
                  @if (r.canLink) {
                    <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.send" [loading]="store.busy() === 'link:' + r.phone"
                            [disabled]="!!store.busy()" (click)="sendLink(r)" [attr.data-testid]="TID.portalAdmin.link(r.index)">{{ 'portalAdmin.panel.sendLink' | transloco }}</button>
                  }
                  @if (r.block; as b) {
                    <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.circle-check" [loading]="store.busy() === 'unblock:' + b.id"
                            [disabled]="!!store.busy()" (click)="unblock(r, b.id)" [attr.data-testid]="TID.portalAdmin.unblock(b.id)">{{ 'portalAdmin.panel.unblock' | transloco }}</button>
                  }
                  @if (r.canBlock || r.canRemove || r.canErase) {
                    <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.ellipsis-vertical" [disabled]="!!store.busy()"
                            [tuiDropdown]="menu" [tuiDropdownOpen]="menuFor() === r.index" (tuiDropdownOpenChange)="menuFor.set($event ? r.index : null)"
                            tuiDropdownAlign="end" [attr.data-testid]="TID.portalAdmin.phoneActions(r.index)">{{ 'portalAdmin.panel.more' | transloco }}</button>
                    <ng-template #menu>
                      <tui-data-list>
                        @if (r.canBlock) {
                          <button tuiOption type="button" iconStart="@tui.ban" class="danger" (click)="block(r)" [attr.data-testid]="TID.portalAdmin.block(r.index)">
                            {{ 'portalAdmin.panel.block' | transloco }}</button>
                        }
                        @if (r.canRemove) {
                          <button tuiOption type="button" iconStart="@tui.trash-2" class="danger" (click)="removeContact(r)"
                                  [attr.data-testid]="TID.portalAdmin.removeContact(r.contactId!)">{{ 'portalAdmin.panel.remove' | transloco }}</button>
                        }
                        @if (r.canErase) {
                          <button tuiOption type="button" iconStart="@tui.eraser" class="danger" (click)="erase(r)" [attr.data-testid]="TID.portalAdmin.erase(r.index)">
                            {{ 'portalAdmin.erase.menu' | transloco }}</button>
                        }
                      </tui-data-list>
                    </ng-template>
                  }
                </div>
              </li>
            }
          </ul>
        } @else {
          <div class="empty">
            <tui-icon icon="@tui.smartphone" />
            <strong>{{ 'portalAdmin.panel.empty' | transloco }}</strong>
            <span>{{ 'portalAdmin.panel.emptyHint' | transloco }}</span>
          </div>
        }

        <div class="add-row">
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.user-round-plus" (click)="addContact()"
                  [disabled]="store.full() || !!store.busy()" [attr.data-testid]="TID.portalAdmin.addContact">{{ 'portalAdmin.panel.addContact' | transloco }}</button>
          @if (store.full()) { <small class="muted">{{ 'portalAdmin.panel.contactsFull' | transloco: { n: (maxContacts | num) } }}</small> }
        </div>

        <section class="sessions" aria-labelledby="portal-sessions-title">
          <div class="toolbar">
            <div class="heads">
              <h4 class="block-title" id="portal-sessions-title"><tui-icon icon="@tui.monitor-smartphone" />{{ 'portalAdmin.sessions.title' | transloco }}</h4>
              <p class="sub">{{ 'portalAdmin.sessions.hint' | transloco }}</p>
            </div>
            @if (store.endable().length) {
              <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.log-out" class="danger" [loading]="store.busy() === 'end:all'"
                      [disabled]="!!store.busy()" (click)="endAll()" [attr.data-testid]="TID.portalAdmin.endStudentSessions">{{ 'portalAdmin.sessions.endAll' | transloco }}</button>
            }
          </div>
          @if (store.sessionsFailed()) {
            <p class="muted"><tui-icon icon="@tui.cloud-off" /> {{ 'portalAdmin.sessions.loadError' | transloco }}</p>
          } @else if (groups().length) {
            <ul class="groups">
              @for (g of groups(); track g.identityId) {
                <li class="group">
                  <div class="g-head">
                    <bdi dir="ltr" class="num">{{ masked(g.phone) }}</bdi>
                    <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.log-out" class="danger" [loading]="store.busy() === 'end:' + g.identityId"
                            [disabled]="!!store.busy()" (click)="endIdentity(g)" [attr.data-testid]="TID.portalAdmin.endSessions(g.identityId)">{{ 'portalAdmin.sessions.endOne' | transloco }}</button>
                  </div>
                  <ul class="devices">
                    @for (s of g.sessions; track $index) {
                      <li>
                        <tui-icon icon="@tui.smartphone" class="d-ico" />
                        <span class="d-text">
                          <span>{{ (s.deviceLabel | deviceLabel) || ('portalAdmin.sessions.unknownDevice' | transloco) }}</span>
                          <small>{{ 'portalAdmin.sessions.lastUsed' | transloco: { at: ((s.lastUsedAt ?? s.createdAt) | appDate: 'datetime') } }}</small>
                        </span>
                      </li>
                    }
                  </ul>
                </li>
              }
            </ul>
          } @else {
            <p class="muted">{{ 'portalAdmin.sessions.empty' | transloco }}</p>
          }
        </section>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .heads { flex: 1 1 240px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .pane-title { margin: 0; font: var(--tui-typography-heading-h6); }
    .sub { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .tools { display: flex; align-items: center; gap: var(--ecms-space-1); }
    .grow { flex: 1; align-self: center; }
    .muted { color: var(--ecms-text-3); margin: 0; font: var(--ecms-font-caption); display: inline-flex; align-items: center; gap: 6px; }
    .danger { color: var(--ecms-bad); }
    .bad { color: var(--ecms-bad); }
    .num { font-variant-numeric: tabular-nums; letter-spacing: .02em; text-align: start; }

    .phones, .groups, .devices { list-style: none; margin: 0; padding: 0; }
    .phones { display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .phone { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: var(--ecms-space-3); padding: var(--ecms-space-3); }
    .phone + .phone { border-block-start: 1px solid var(--ecms-border); }
    .ph-ico { display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      color: var(--ecms-text-2); tui-icon { font-size: 18px; } }
    .phone[data-state='eligible'] .ph-ico { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .phone[data-state='blocked'] .ph-ico { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .ph-text { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; }
    .ph-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-2); }
    .ph-line .num { font-weight: 600; font-size: 15px; }
    .ph-meta { display: flex; flex-wrap: wrap; gap: 2px var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .ph-reason { display: flex; align-items: flex-start; gap: 6px; margin: 2px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6;
      tui-icon { font-size: 15px; flex: none; margin-block-start: 2px; } }
    .ph-reason.bad { color: var(--ecms-bad); }
    .block-meta { display: block; color: var(--ecms-text-3); }
    .ph-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ecms-space-1); }

    .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: var(--ecms-space-5) var(--ecms-space-4); text-align: center;
      border: 1px dashed var(--ecms-border); border-radius: var(--ecms-radius-m); color: var(--ecms-text-2);
      tui-icon { font-size: 24px; color: var(--ecms-text-3); } span { font: var(--ecms-font-caption); } }
    .add-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); }

    .sessions { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    .block-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-subheading); font-weight: 600;
      tui-icon { font-size: 18px; color: var(--ecms-text-3); } }
    .groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--ecms-space-3); }
    .group { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .g-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); .num { font-weight: 600; } }
    .devices { display: flex; flex-direction: column; gap: 6px; }
    .devices li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .d-ico { font-size: 16px; color: var(--ecms-text-3); margin-block-start: 2px; flex: none; }
    .d-text { display: flex; flex-direction: column; min-inline-size: 0; overflow-wrap: anywhere; small { color: var(--ecms-text-3); font: var(--ecms-font-caption); } }

    @media (max-width: 599.98px) {
      .phone { grid-template-columns: auto minmax(0, 1fr); }
      .ph-actions { grid-column: 1 / -1; justify-content: flex-start; }
      .ph-actions > [tuiButton] { flex: 1 1 auto; }
      .groups { grid-template-columns: minmax(0, 1fr); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentPortalPanel {
  protected readonly TID = TID;
  protected readonly viaIcon = VIA_ICON;
  protected readonly stateAppearance = STATE_APPEARANCE;
  protected readonly maxContacts = PORTAL_LIMITS.maxContactsPerStudent;
  /** the student's id (the form extension slot passes it) */
  readonly recordId = input.required<number>();

  protected readonly store = inject(StudentPortalStore);
  private app = inject(AppContext);
  private dialogs = inject(EcmsDialogs);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private doc = inject(DOCUMENT);
  private destroyRef = inject(DestroyRef);

  protected readonly access = this.store.access;
  protected readonly rows = this.store.rows;
  protected readonly groups = this.store.groups;
  protected readonly menuFor = signal<number | null>(null);
  /** the center's Arabic name (the guardian's message is Arabic) */
  private readonly centerName = computed(() => this.app.displayName().ar);

  constructor() {
    effect(() => {
      const id = this.recordId();
      untracked(() => void this.store.load(id).catch(() => undefined));
    });
  }

  protected readonly relation = relationLabel;

  protected masked(e164: string): string {
    return maskedPhone(e164, this.i18n.numerals());
  }

  protected reload(): void {
    void this.store.load(this.recordId()).catch(() => undefined);
  }

  protected async sendLink(r: PhoneRow): Promise<void> {
    try {
      const res = await this.store.issueLink(r.phone);
      if (!res) return;
      const view = loginLinkView(res, r.phone, this.doc.location.origin, this.centerName());
      if (!view) {
        this.toast.error(null, 'portalAdmin.panel.linkInvalid');
        return;
      }
      await this.dialogs.open<void, LoginLinkDialogData>(PortalLoginLinkDialog, {
        data: { link: view, masked: this.masked(r.phone), centerName: this.i18n.l(this.app.displayName()), studentId: this.recordId() },
        label: this.i18n.t('portalAdmin.link.title'), size: 's', destroyRef: this.destroyRef,
      });
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async addContact(): Promise<void> {
    const a = this.access();
    if (!a || this.store.full()) return;
    await this.dialogs.open<boolean, ContactDialogData>(PortalContactDialog, {
      data: { store: this.store, linked: a.phones.map((p) => p.phone) },
      label: this.i18n.t('portalAdmin.contact.title'), size: 's', destroyRef: this.destroyRef,
    });
  }

  protected async block(r: PhoneRow): Promise<void> {
    this.menuFor.set(null);
    await this.dialogs.open<boolean, BlockDialogData>(PortalBlockDialog, {
      data: { store: this.store, phone: r.phone, masked: this.masked(r.phone) },
      label: this.i18n.t('portalAdmin.block.title'), size: 's', destroyRef: this.destroyRef,
    });
  }

  /** «حذف بيانات البوابة لهذا الرقم» (portal:manage): the dialog explains, asks for a reason, erases and shows the counts. */
  protected async erase(r: PhoneRow): Promise<void> {
    this.menuFor.set(null);
    if (!r.canErase) return;
    await this.dialogs.open<unknown, EraseDialogData>(PortalEraseDialog, {
      data: { store: this.store, phone: r.phone, masked: this.masked(r.phone), ...eraseDefaults(r) },
      label: this.i18n.t('portalAdmin.erase.title'), size: 'm', destroyRef: this.destroyRef,
    });
  }

  protected async unblock(r: PhoneRow, blockId: number): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('portalAdmin.panel.confirmUnblockTitle'),
      message: this.i18n.t('portalAdmin.panel.confirmUnblockMessage', { phone: this.masked(r.phone) }),
      confirmText: this.i18n.t('portalAdmin.panel.unblock'), icon: 'circle-check',
    });
    if (!ok) return;
    await this.act(() => this.store.unblock(blockId), 'portalAdmin.panel.unblocked');
  }

  protected async removeContact(r: PhoneRow): Promise<void> {
    this.menuFor.set(null);
    if (r.contactId === null) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('portalAdmin.panel.confirmRemoveTitle'),
      message: this.i18n.t('portalAdmin.panel.confirmRemoveMessage', { phone: this.masked(r.phone) }),
      confirmText: this.i18n.t('portalAdmin.panel.remove'), danger: true, icon: 'trash-2',
    });
    if (!ok) return;
    await this.act(() => this.store.removeContact(r.contactId!), 'portalAdmin.panel.removed');
  }

  protected async endIdentity(g: SessionGroup): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('portalAdmin.panel.confirmEndTitle'),
      message: this.i18n.t('portalAdmin.panel.confirmEndMessage', { phone: this.masked(g.phone) }),
      confirmText: this.i18n.t('portalAdmin.panel.confirmEnd'), danger: true, icon: 'log-out',
    });
    if (!ok) return;
    await this.act(() => this.store.endIdentity(g.identityId), 'portalAdmin.panel.ended');
  }

  protected async endAll(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('portalAdmin.sessions.confirmAllTitle'),
      message: this.i18n.t('portalAdmin.sessions.confirmAllMessage'),
      confirmText: this.i18n.t('portalAdmin.sessions.endAll'), danger: true, icon: 'log-out',
      confirmTestId: `${TID.portalAdmin.endStudentSessions}-ok`,
    });
    if (!ok) return;
    await this.act(() => this.store.endAll(), 'portalAdmin.sessions.allEnded');
  }

  private async act(fn: () => Promise<unknown>, doneKey: string): Promise<void> {
    try {
      if ((await fn()) !== undefined) this.toast.success(this.i18n.t(doneKey));
    } catch (e) {
      this.toast.error(e);
    }
  }
}
