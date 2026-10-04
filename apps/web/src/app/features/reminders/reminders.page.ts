import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TuiDay } from '@taiga-ui/cdk';
import { TuiButton, TuiCalendar, TuiCheckbox, TuiDropdown, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiSegmented, TuiSkeleton, TuiSwitch, TuiTabs } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, addDays, type DueReminderScope, type ReminderKind } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { dayToIso, isoToDay } from '../../core/ui/taiga.providers';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from '../payments/billing-api';
import { cairoNow, injectCairoClock } from '../attendance/session-phase';
import { ReminderAccess, RemindersApi } from './reminders-api';
import {
  absenceItems, canSend, dueItems, isSent, pruneSelection, queueOf, selectionState, visibleItems, withSent, type ReminderItem,
} from './reminders.model';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TAB_ICONS: Record<ReminderKind, string> = { absence: '@font.person_off', due: '@font.payments' };

/**
 * /reminders?tab=absence|due&date=YYYY-MM-DD&scope=due|overdue — رسائل واتساب لأولياء الأمور.
 * Every «ابعت واتساب» is a plain link to wa.me (opens WhatsApp in a new tab, or the system browser in the desktop app)
 * and records the message through POST /api/reminders/log. Browsers block several popups at once, so queue mode
 * («ابعت للي بعده») opens one chat per tap, walking the selected (or all) rows that were not sent yet.
 */
@Component({
  selector: 'ecms-reminders',
  imports: [
    FormsModule, RouterLink, TuiButton, TuiCalendar, TuiCheckbox, TuiDropdown, TuiHint, TuiIcon, TuiSegmented, TuiSkeleton, TuiSwitch, TuiTabs,
    TranslocoDirective, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('reminders')],
  templateUrl: './reminders.page.html',
  styleUrl: './reminders.page.scss',
  host: { class: 'ecms-canvas' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RemindersPage {
  private api = inject(RemindersApi);
  private billing = inject(BillingApi);
  private router = inject(Router);
  private toast = inject(Toast);
  private app = inject(AppContext);
  private auth = inject(AuthService);
  protected readonly access = inject(ReminderAccess);
  protected readonly TID = TID;
  protected readonly tabIcons = TAB_ICONS;
  private readonly clock = injectCairoClock();

  /** query params (component input binding) */
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });
  readonly dateParam = input<string | undefined>(undefined, { alias: 'date' });
  readonly scopeParam = input<string | undefined>(undefined, { alias: 'scope' });

  readonly tabs = computed<ReminderKind[]>(() => (this.access.canSendDues() ? ['absence', 'due'] : ['absence']));
  readonly tab = computed<ReminderKind>(() => (this.tabParam() === 'due' && this.tabs().includes('due') ? 'due' : 'absence'));
  readonly tabIndex = computed(() => this.tabs().indexOf(this.tab()));
  readonly date = computed(() => {
    const d = this.dateParam();
    return d && ISO_DATE.test(d) ? d : this.clock().date;
  });
  readonly isToday = computed(() => this.date() === this.clock().date);
  readonly day = computed(() => isoToDay(this.date()));
  readonly scope = computed<DueReminderScope>(() => (this.scopeParam() === 'overdue' ? 'overdue' : 'due'));
  readonly canEditTemplates = computed(() => this.auth.can('settings:center'));
  protected readonly pickerOpen = signal(false);

  readonly unsentOnly = signal(false);
  readonly selected = signal<ReadonlySet<string>>(new Set());
  /** reminders sent from this screen: key → sentAt (until the list reloads from the server) */
  private readonly sent = signal<ReadonlyMap<string, string>>(new Map());
  /** messages shown in full */
  readonly expanded = signal<ReadonlySet<string>>(new Set());

  readonly center = rxResource({ stream: () => this.billing.centerSettings({ fresh: true }) });
  readonly absences = rxResource({
    params: () => (this.tab() === 'absence' && this.access.canSend() ? this.date() : undefined),
    stream: ({ params }) => this.api.absences(params),
  });
  readonly dues = rxResource({
    params: () => (this.tab() === 'due' && this.access.canSendDues() ? this.scope() : undefined),
    stream: ({ params }) => this.api.dues(params),
  });

  private readonly current = computed(() => (this.tab() === 'absence' ? this.absences : this.dues));
  readonly loading = computed(() => this.current().isLoading() || this.center.isLoading());
  readonly loadError = computed(() => !!this.current().error());

  /** every row of the current tab, messages rendered, local sends applied */
  readonly items = computed<ReminderItem[]>(() => {
    if (this.center.isLoading()) return [];
    const s = this.center.hasValue() ? this.center.value() : null;
    const name = s?.nameAr || this.app.tenant()?.nameAr || '';
    const list = this.tab() === 'absence'
      ? absenceItems(this.absences.hasValue() ? this.absences.value() : [], { template: s?.waAbsenceTemplate ?? null, name })
      : dueItems(this.dues.hasValue() ? this.dues.value() : [], { template: s?.waDueTemplate ?? null, name });
    return withSent(list, this.sent());
  });
  readonly visible = computed(() => visibleItems(this.items(), this.unsentOnly()));
  readonly sentCount = computed(() => this.items().filter(isSent).length);
  readonly queue = computed(() => queueOf(this.visible(), this.selected()));
  readonly next = computed(() => this.queue()[0] ?? null);
  readonly selection = computed(() => selectionState(this.visible(), this.selected()));
  /** select-all checkbox value: null = some (Taiga shows a null model as indeterminate) */
  readonly allChecked = computed(() => ({ all: true, none: false, some: null })[this.selection()]);
  readonly selectable = computed(() => this.visible().some(canSend));

  constructor() {
    // a new list (date / tab / scope / reload) keeps only the selections that still exist
    effect(() => {
      const items = this.items();
      untracked(() => {
        const pruned = pruneSelection(items, this.selected());
        if (pruned.size !== this.selected().size) this.selected.set(pruned);
      });
    });
  }

  /* ---------------------------------------------------------------- navigation */

  selectTab(index: number) {
    const tab = this.tabs()[index];
    if (tab && tab !== this.tab()) this.navigate({ tab: tab === 'absence' ? null : tab });
  }
  go(days: number) {
    this.navigate({ date: addDays(this.date(), days) });
  }
  today() {
    this.navigate({ date: null });
  }
  pick(d: TuiDay | null) {
    this.pickerOpen.set(false);
    const v = dayToIso(d);
    if (v) this.navigate({ date: v });
  }
  setScope(scope: DueReminderScope) {
    if (scope !== this.scope()) this.navigate({ scope: scope === 'due' ? null : scope });
  }
  reload() {
    this.center.reload();
    this.current().reload();
  }
  private navigate(params: { tab?: string | null; date?: string | null; scope?: string | null }) {
    const queryParams = { ...params };
    if (queryParams.date === this.clock().date) queryParams.date = null;
    void this.router.navigate([], { queryParams, queryParamsHandling: 'merge', replaceUrl: true }).catch((e) => this.toast.error(e));
  }

  /* ---------------------------------------------------------------- selection */

  toggle(key: string) {
    const next = new Set(this.selected());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.selected.set(next);
  }
  toggleAll() {
    this.selected.set(this.selection() === 'all' ? new Set() : new Set(this.visible().filter(canSend).map((i) => i.key)));
  }
  toggleMessage(key: string) {
    const next = new Set(this.expanded());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.expanded.set(next);
  }

  /* ---------------------------------------------------------------- sending */

  /**
   * Click on a wa.me link (row button or queue button): the browser opens the chat itself (the link's default
   * action), we record it. Marked sent right away so the queue moves on; rolled back if the log fails.
   */
  send(item: ReminderItem) {
    if (!item.phone || !item.link) return;
    const previous = this.sent().get(item.key);
    this.setSent(item.key, new Date().toISOString());
    this.api.log({ kind: item.kind, studentId: item.studentId, phone: item.phone, message: item.message, ref: item.ref }).subscribe({
      next: (entry) => this.setSent(item.key, entry.sentAt),
      error: (e) => {
        this.setSent(item.key, previous ?? null);
        this.toast.error(e, 'reminders.logError');
      },
    });
  }

  private setSent(key: string, at: string | null) {
    const next = new Map(this.sent());
    if (at) next.set(key, at);
    else next.delete(key);
    this.sent.set(next);
  }

  /* ---------------------------------------------------------------- view helpers */

  protected sentToday(iso: string): boolean {
    return cairoNow(new Date(iso)).date === this.clock().date;
  }
  protected initials(name: string): string {
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('');
  }
}
