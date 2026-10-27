import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  ACCESS_MODE_OPTIONS, SUBSCRIPTION_STATE_OPTIONS, cairoToday,
  type ApiError, type L, type SaasSubscriptionDetail, type SaasSubscriptionDto, type SaasSubscriptionEventDto, type SubscriptionState,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { AppDatePipe, I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { CenterInvoices } from '../billing/center-invoices';
import { OverrideDialog, type OverrideDialogData } from './override.dialog';
import { PlanStatePanel } from './plan-state';
import {
  KNOWN_EVENT_KINDS, actorOf, countdownTarget, daysLeft, eventIcon, eventReasonKey, overrideActions, overrideOfEvent, packsRemovedOf, type OverrideAction,
} from './subscription-view';

type Load = 'loading' | 'ready' | 'none' | 'error';

/** The engine row of `saas-subscription` (registry/platform.ts), read when the detail endpoint is not served yet. */
interface SubscriptionRecord {
  id: number;
  planId: { id: number; display: string } | null;
  state: SubscriptionState;
  billingMode: 'free' | 'invoice';
  period: 'month' | 'year' | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  readOnlyEndsAt: string | null;
  lockedEndsAt: string | null;
  cancelAtPeriodEnd: boolean | null;
  exemptUntil: string | null;
  payOfferedAt: string | null;
}

/**
 * The center-detail «اشتراك المركز» panel (docs/SAAS-DESIGN.md §5.6, §4.6): plan, state and access, the dates that
 * matter for the state (with the days left), the overrides (each in OverrideDialog with a required reason), the
 * center's invoices and payments with «إصدار فاتورة» (Phase 2, W4: billing/center-invoices.ts) and the event timeline
 * (subscription_events, newest first). Data: GET API.platform.subscriptions.get (A1). While that
 * endpoint is missing the panel shows the engine's `saas-subscription` row without a timeline or overrides.
 * Phase 10: «الباقة وما تشمله» (PlanStatePanel, SaasSubscriptionDto.planState from B1: entitlements, «يستمر التعلّم
 * حتى», a paid plan starting later, the plan at the renewal, the packs, the learning storage) and the override
 * «استمرار التعلّم» (`learning-grace`); the platform's own notes (the plans' migration, the grace) read in words.
 */
@Component({
  selector: 'ecms-subscription-panel',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiStatus, StatusBadge, CenterInvoices, PlanStatePanel, ...I18N_PIPES],
  providers: [AppDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card" [attr.data-testid]="TID.subscriptionPanel">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.calendar-sync" /></span>
        <div>
          <h2>{{ 'platform.subscription.title' | transloco }}</h2>
          @if (sub(); as s) { <div class="hint">{{ s.plan.name | l }}@if (s.billingMode === 'free') { · {{ 'platform.subscription.founding' | transloco }} }</div> }
        </div>
        <div class="actions">
          <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.refresh-cw" (click)="load()"
                  [tuiHint]="'platform.subscription.reload' | transloco">{{ 'platform.subscription.reload' | transloco }}</button>
        </div>
      </header>

      @switch (state()) {
        @case ('loading') { <div class="loading"><tui-loader size="m" /></div> }
        @case ('none') {
          <div class="notice warn" data-testid="subscription-missing"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.subscription.none' | transloco }}</span></div>
        }
        @case ('error') {
          <div class="notice bad"><tui-icon icon="@tui.cloud-off" />
            <span class="grow">{{ 'errors.generic' | transloco }}</span>
            <button tuiButton type="button" size="s" appearance="secondary" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </div>
        }
        @default {
          @if (sub(); as s) {
            <div class="states">
              <span [attr.data-testid]="TID.subscriptionState" [attr.data-state]="s.state"><ecms-status-badge [value]="s.state" [options]="stateOptions" /></span>
              <ecms-status-badge [value]="s.access" [options]="accessOptions" />
              @if (s.cancelAtPeriodEnd) { <span tuiBadge tuiStatus appearance="warning" size="m">{{ 'platform.subscription.cancelAtEnd' | transloco }}</span> }
            </div>
            @if (countdown(); as c) {
              <p class="countdown" [class.late]="c.days < 0">
                <tui-icon icon="@tui.hourglass" />
                @if (c.days >= 0) { {{ 'platform.subscription.countdown.' + c.key | transloco: { n: (c.days | num), date: (c.date | appDate) } }} }
                @else { {{ 'platform.subscription.countdownPast.' + c.key | transloco: { date: (c.date | appDate) } }} }
              </p>
            }
            <dl class="kv">
              @for (row of dates(); track row.key) {
                <dt>{{ 'platform.subscription.dates.' + row.key | transloco }}</dt>
                <dd class="num">@if (row.time) { {{ row.value | appDate: 'datetime' }} } @else { {{ row.value | appDate }} }</dd>
              }
              @if (s.period) {
                <dt>{{ 'platform.subscription.dates.period' | transloco }}</dt>
                <dd>{{ 'platform.subscription.period.' + s.period | transloco }}</dd>
              }
            </dl>

            <!-- Phase 10: what the center has, the grace, what is scheduled, the packs and the learning storage -->
            @if (s.planState; as ps) { <ecms-plan-state [state]="ps" /> }

            @if (readOnly()) {
              <div class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'platform.subscription.readOnly' | transloco }}</span></div>
            } @else if (actions().length) {
              <div class="overrides">
                @for (a of actions(); track a.action) {
                  <button tuiButton type="button" size="s" appearance="secondary" [iconStart]="'@tui.' + a.icon" [disabled]="!!a.disabledWhy"
                          [tuiHint]="a.disabledWhy ? ('platform.subscription.why.' + a.disabledWhy | transloco) : null"
                          (click)="open(a)" [attr.data-testid]="TID.override(a.action)">
                    {{ actionLabel(a, s) | transloco }}
                  </button>
                }
              </div>
            }

            <ecms-center-invoices [tenantId]="tenantId()" [centerName]="centerName()" [readOnly]="archived()" (issued)="load()" />

            @if (!readOnly()) {
              <h3 class="tl-title" id="subscription-timeline-title">{{ 'platform.subscription.timeline' | transloco }}</h3>
              @if (!events().length) {
                <p class="muted">{{ 'platform.subscription.noEvents' | transloco }}</p>
              } @else {
                <!-- a scrolling region (max 480px): focusable and named, so the keyboard can scroll it (axe scrollable-region-focusable) -->
                <ol class="timeline" tabindex="0" aria-labelledby="subscription-timeline-title" [attr.data-testid]="TID.timeline">
                  @for (e of events(); track e.id) {
                    <li class="ev" [class.shadow]="e.shadow">
                      <span class="ev-ico"><tui-icon [icon]="'@tui.' + icon(e)" /></span>
                      <div class="ev-body">
                        <div class="ev-line">
                          <strong>
                            @if (override(e); as o) { {{ 'platform.subscription.actions.' + o | transloco }} }
                            @else if (known(e.kind)) { {{ 'platform.subscription.events.' + e.kind | transloco }} }
                            @else { <bdi dir="ltr">{{ e.kind }}</bdi> }
                          </strong>
                          @if ((e.fromState || e.toState) && e.fromState !== e.toState) {
                            <span class="move">
                              @if (e.fromState) { <ecms-status-badge [value]="e.fromState" [options]="stateOptions" /> }
                              <tui-icon icon="@tui.arrow-right" class="rtl-flip" />
                              @if (e.toState) { <ecms-status-badge [value]="e.toState" [options]="stateOptions" /> }
                            </span>
                          }
                          @if (e.shadow) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.subscription.shadow' | transloco }}</span> }
                        </div>
                        @if (override(e); as o) {
                          @let det = e.details ?? {};
                          @switch (o) {
                            @case ('extend-trial') { @if (det['days']) { <p class="ev-detail">{{ 'platform.subscription.detail.days' | transloco: { n: ($any(det['days']) | num) } }}</p> } }
                            @case ('exempt') {
                              <p class="ev-detail">@if (det['exemptUntil']) { {{ 'platform.subscription.detail.exemptUntil' | transloco: { date: ($any(det['exemptUntil']) | appDate) } }} }
                                @else { {{ 'platform.subscription.detail.exemptCleared' | transloco }} }</p>
                            }
                            @case ('set-plan') {
                              <p class="ev-detail"><bdi>{{ planName($any(det['planCode'])) }}</bdi>
                                @if (det['period']) { · {{ 'platform.subscription.period.' + det['period'] | transloco }} }
                                @if (det['when'] === 'renewal') { · {{ 'platform.subscription.fields.whenRenewal' | transloco }} }</p>
                            }
                            @case ('learning-grace') {
                              <p class="ev-detail">@if (det['learningGraceUntil']) { {{ 'platform.subscription.detail.graceUntil' | transloco: { date: ($any(det['learningGraceUntil']) | appDate) } }} }
                                @else { {{ 'platform.subscription.detail.graceCleared' | transloco }} }</p>
                            }
                          }
                          @if (packsRemoved(det); as n) { <p class="ev-detail">{{ 'platform.subscription.detail.packsRemoved' | transloco: { n: (n | num) } }}</p> }
                        }
                        @if (reasonKey(e); as rk) { <p class="ev-detail">{{ rk | transloco: reasonParams(e) }}</p> }
                        @else if (e.reason) { <p class="ev-reason"><bdi>{{ e.reason }}</bdi></p> }
                        <div class="ev-meta">
                          <span>{{ e.at | appDate: 'datetime' }}</span>
                          @let who = actor(e.actor);
                          <span>@if (who.kind === 'other') { <bdi dir="ltr">{{ e.actor }}</bdi> }
                            @else if (who.kind === 'admin' && who.id !== null && adminNames().get(who.id); as name) { <bdi>{{ name }}</bdi> }
                            @else { {{ 'platform.subscription.actor.' + who.kind | transloco }} }</span>
                        </div>
                      </div>
                    </li>
                  }
                </ol>
              }
            }
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .loading { display: grid; place-items: center; min-block-size: 120px; }
    .grow { flex: 1; align-self: center; }
    .states { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block-end: var(--ecms-space-3); }
    .countdown { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0 0 var(--ecms-space-4); color: var(--ecms-text); font-weight: 500; }
    .countdown tui-icon { color: var(--ecms-text-3); font-size: 18px; }
    .countdown.late { color: var(--ecms-warn); }
    .kv { margin-block-end: var(--ecms-space-4); }
    .overrides { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); padding-block: var(--ecms-space-3); border-block: 1px solid var(--ecms-border); }
    .tl-title { margin: var(--ecms-space-4) 0 var(--ecms-space-3); font: var(--ecms-font-subheading); font-weight: 600; }
    .muted { margin: 0; color: var(--ecms-text-3); }
    .timeline { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; max-block-size: 480px; overflow: auto; }
    .ev { position: relative; display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: var(--ecms-space-3); padding-block-end: var(--ecms-space-3); }
    .ev::before { content: ''; position: absolute; inset-block: 32px 0; inset-inline-start: 15px; inline-size: 2px; background: var(--ecms-border); }
    .ev:last-child::before { display: none; }
    .ev-ico { display: grid; place-items: center; inline-size: 32px; block-size: 32px; border-radius: 50%; background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .ev.shadow .ev-ico { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .ev-body { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; padding-block-start: 5px; }
    .ev-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .move { display: inline-flex; align-items: center; gap: 4px; }
    .move tui-icon { font-size: 14px; color: var(--ecms-text-3); }
    .ev-reason { margin: 0; color: var(--ecms-text); white-space: pre-line; overflow-wrap: anywhere; }
    .ev-detail { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .ev-meta { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
})
export class SubscriptionPanel {
  readonly tenantId = input.required<number>();
  readonly centerName = input('');
  /** a deleted center (center-wipe.ts): its subscription and invoices are read, never changed (no override, no issue) */
  readonly archived = input(false);

  protected readonly TID = ADMIN_TID;
  protected readonly stateOptions = SUBSCRIPTION_STATE_OPTIONS;
  protected readonly accessOptions = ACCESS_MODE_OPTIONS;
  private api = inject(AdminApi);
  private models = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private dialogs = inject(EcmsDialogs);
  private access = inject(PlatformAccess);
  private destroyRef = inject(DestroyRef);
  private datePipe = inject(AppDatePipe);

  readonly state = signal<Load>('loading');
  readonly detail = signal<SaasSubscriptionDetail | null>(null);
  /** the detail endpoint is missing: the engine row only (no timeline, no overrides) */
  readonly readOnly = signal(false);
  /** names of the platform staff in the timeline (platform-admin:read; otherwise «فريق المنصة») */
  readonly adminNames = signal<ReadonlyMap<number, string>>(new Map());
  private readonly plans = signal<{ code: string; name: L }[] | null>(null);

  protected readonly sub = computed(() => this.detail()?.subscription ?? null);
  protected readonly events = computed(() => this.detail()?.events ?? []);
  protected readonly actions = computed(() => {
    const s = this.sub();
    return s && !this.archived() ? overrideActions(s, (p) => this.access.can(p)) : [];
  });
  protected readonly countdown = computed(() => {
    const s = this.sub();
    const t = s ? countdownTarget(s) : null;
    const days = t ? daysLeft(t.date, cairoToday()) : null;
    return t && days !== null ? { ...t, days } : null;
  });
  /** the dates the state makes relevant, in timeline order (empty ones left out) */
  protected readonly dates = computed(() => {
    const s = this.sub();
    if (!s) return [];
    const rows: { key: string; value: string | null; time?: boolean }[] = [
      { key: 'trialEndsAt', value: s.trialEndsAt },
      { key: 'currentPeriodStart', value: s.currentPeriodStart },
      { key: 'currentPeriodEnd', value: s.currentPeriodEnd },
      { key: 'graceEndsAt', value: s.graceEndsAt },
      { key: 'readOnlyEndsAt', value: s.readOnlyEndsAt },
      { key: 'lockedEndsAt', value: s.lockedEndsAt },
      { key: 'exemptUntil', value: s.exemptUntil },
      { key: 'payOfferedAt', value: s.payOfferedAt, time: true },
    ];
    return rows.filter((r) => !!r.value);
  });

  constructor() {
    effect(() => {
      const id = this.tenantId();
      // a delete ends the subscription (center-wipe.ts): read again once the center is archived
      this.archived();
      untracked(() => void this.load(id));
    });
  }

  async load(id = this.tenantId()): Promise<void> {
    if (!this.detail()) this.state.set('loading');
    try {
      this.detail.set(await firstValueFrom(this.api.subscription(id)));
      this.readOnly.set(false);
      this.state.set('ready');
      void this.loadAdminNames();
      if (this.events().some((e) => overrideOfEvent(e) === 'set-plan' || e.kind === 'note')) void this.billablePlans();
    } catch (e) {
      const code = (e as { error?: ApiError })?.error?.code;
      if (code === 'subscription_not_found') {
        this.detail.set(null);
        this.state.set('none');
      } else if (isMissingEndpoint(e)) {
        await this.loadFromEngine(id);
      } else {
        this.state.set('error');
      }
    }
  }

  /** GET API.platform.subscriptions.get is missing: the engine's read-only row of `saas-subscription`. */
  private async loadFromEngine(tenantId: number): Promise<void> {
    try {
      const r = await firstValueFrom(this.models.search<SubscriptionRecord>('saas-subscription', { domain: ['tenantId', '=', tenantId], limit: 1 }));
      const rec = r.records[0];
      if (!rec) {
        this.detail.set(null);
        this.state.set('none');
        return;
      }
      const code = rec.planId?.display ?? '';
      const sub: SaasSubscriptionDto = {
        id: rec.id, tenantId, plan: { code, name: { ar: code, en: code }, billable: rec.billingMode !== 'free' }, billingMode: rec.billingMode,
        state: rec.state, access: 'full', period: rec.period, trialEndsAt: rec.trialEndsAt, currentPeriodStart: rec.currentPeriodStart,
        currentPeriodEnd: rec.currentPeriodEnd, graceEndsAt: rec.graceEndsAt, readOnlyEndsAt: rec.readOnlyEndsAt, lockedEndsAt: rec.lockedEndsAt,
        cancelAtPeriodEnd: !!rec.cancelAtPeriodEnd, exemptUntil: rec.exemptUntil, payOfferedAt: rec.payOfferedAt, version: 0,
      };
      // access is the tenant's own column: read it so the badge is right
      const t = await firstValueFrom(this.models.get<{ access: SaasSubscriptionDto['access'] | null }>('tenant', tenantId)).catch(() => null);
      if (t?.access) sub.access = t.access;
      this.detail.set({ subscription: sub, events: [] });
      this.readOnly.set(true);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  /** The staff names behind `admin:<id>` actors (best effort: a role without platform-admin:read keeps «فريق المنصة»). */
  private async loadAdminNames(): Promise<void> {
    const ids = [...new Set(this.events().map((e) => actorOf(e.actor)).filter((a) => a.kind === 'admin' && a.id !== null).map((a) => a.id!))];
    const missing = ids.filter((i) => !this.adminNames().has(i));
    if (!missing.length || !this.access.can('platform-admin:read')) return;
    try {
      const r = await firstValueFrom(this.models.search<{ name: string }>('platform-admin', {
        domain: ['id', 'in', missing], fields: ['name'], active: 'all', limit: missing.length,
      }));
      this.adminNames.set(new Map([...this.adminNames(), ...r.records.map((a) => [a.id, a.name] as const)]));
    } catch {
      /* the role label stays */
    }
  }

  protected icon(e: SaasSubscriptionEventDto): string {
    return eventIcon(e);
  }
  protected known(kind: string): boolean {
    return KNOWN_EVENT_KINDS.has(kind);
  }
  protected override(e: SaasSubscriptionEventDto) {
    return overrideOfEvent(e);
  }

  /** The packs an override took to 0 (review 2: a «now» move to a plan that cannot hold them), or 0. */
  protected packsRemoved(details: Readonly<Record<string, unknown>>): number {
    return packsRemovedOf(details);
  }
  protected reasonKey(e: SaasSubscriptionEventDto): string | null {
    return eventReasonKey(e);
  }

  /** what a system note's text names (Phase 10: the grace's last day, the plans of a move) */
  protected reasonParams(e: SaasSubscriptionEventDto): Record<string, string> {
    const d = e.details ?? {};
    const date = typeof d['until'] === 'string' ? d['until'] : typeof d['learningGraceUntil'] === 'string' ? d['learningGraceUntil'] : null;
    return {
      date: date ? this.datePipe.transform(date) : '',
      from: typeof d['from'] === 'string' ? this.planName(d['from']) : '',
      to: typeof d['to'] === 'string' ? this.planName(d['to']) : '',
    };
  }

  /** a plan code of an event → its name when the plans are loaded (billable ones), else the code */
  protected planName(code: string | undefined): string {
    const p = this.plans()?.find((x) => x.code === code);
    return p ? this.i18n.l(p.name) : (code ?? '');
  }

  protected actor(actor: string) {
    return actorOf(actor);
  }

  /** «تعيين كمركز مؤسس» / «إلغاء وضع المركز المؤسس» depend on the current mode */
  protected actionLabel(a: OverrideAction, s: SaasSubscriptionDto): string {
    if (a.action === 'set-founding') return s.billingMode === 'free' ? 'platform.subscription.actions.unsetFounding' : 'platform.subscription.actions.set-founding';
    return `platform.subscription.actions.${a.action}`;
  }

  protected async open(a: OverrideAction): Promise<void> {
    const s = this.sub();
    if (!s || a.disabledWhy) return;
    const plans = a.action === 'set-plan' ? await this.billablePlans() : [];
    const label = this.i18n.t(this.actionLabel(a, s));
    const ok = await this.dialogs.open<boolean, OverrideDialogData>(OverrideDialog, {
      label, size: 's', destroyRef: this.destroyRef,
      data: { tenantId: this.tenantId(), centerName: this.centerName(), action: a.action, subscription: s, plans },
    });
    if (!ok) return;
    this.toast.success(this.i18n.t(a.action === 'note' ? 'platform.subscription.noteSaved' : 'platform.subscription.saved'));
    await this.load();
  }

  private async billablePlans(): Promise<{ code: string; name: L }[]> {
    const known = this.plans();
    if (known) return known;
    try {
      const r = await firstValueFrom(this.models.search<{ code: string; name: L | null; nameAr: string }>('saas-plan', {
        domain: ['billable', '=', true], fields: ['code', 'name', 'nameAr'], order: 'sort asc',
      }));
      this.plans.set(r.records.map((p) => ({ code: p.code, name: p.name ?? { ar: p.nameAr, en: p.nameAr } })));
    } catch {
      this.plans.set([]);
    }
    return this.plans() ?? [];
  }
}
