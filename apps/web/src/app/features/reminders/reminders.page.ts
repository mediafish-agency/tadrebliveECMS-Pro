import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TuiDay } from '@taiga-ui/cdk';
import { TuiButton, TuiCalendar, TuiCheckbox, TuiDropdown, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented, TuiSkeleton, TuiSwitch, TuiTabs } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { REMINDER_MESSAGE_MAX, TID, WA_TID, addDays, reminderKey, type DueReminderScope, type ReminderKind } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { dayToIso, isoToDay } from '../../core/ui/taiga.providers';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from '../payments/billing-api';
import { cairoNow, injectCairoClock } from '@ecms/client/attendance/session-phase';
import { WaSendService } from '../whatsapp/wa-send.service';
import { WaStatusChip } from '../whatsapp/wa-status-chip';
import { ReminderAccess, RemindersApi } from './reminders-api';
import {
  absenceItems, canSend, dueItems, isSent, pruneSelection, queueStatus, selectionState, visibleItems, withSent,
  type ReminderItem, type SentMark,
} from './reminders.model';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The two lists of this page (marks and exam results are sent from the attendance and exam sheets). */
type RemindersTab = Extract<ReminderKind, 'absence' | 'due'>;
const TAB_ICONS: Record<RemindersTab, string> = { absence: '@tui.user-x', due: '@tui.banknote' };

/**
 * /reminders?tab=absence|due&date=YYYY-MM-DD&scope=due|overdue — رسائل واتساب لأولياء الأمور.
 * Every «إرسال واتساب» is a plain link to wa.me (opens WhatsApp in a new tab, or the system browser in the desktop app)
 * and records the message through POST /api/reminders/log (left click, keyboard, and middle click / new tab).
 * Browsers block several popups at once, so queue mode («إرسال للتالي») opens one chat per tap, walking the selected
 * (or all) rows that were not sent yet. A text over REMINDER_MESSAGE_MAX gets no link at all (checked before opening).
 */
@Component({
  selector: 'ecms-reminders',
  imports: [
    FormsModule, RouterLink, TuiButton, TuiButtonLoading, TuiCalendar, TuiCheckbox, TuiDropdown, TuiHint, TuiIcon, TuiSegmented, TuiSkeleton, TuiSwitch, TuiTabs,
    TranslocoDirective, PageHeader, EmptyState, WaStatusChip, ...I18N_PIPES,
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
  private i18n = inject(I18nService);
  protected readonly access = inject(ReminderAccess);
  /** Phase 5: a kind in `api` mode is sent through the center's WhatsApp Business number (the plain wa.me link otherwise) */
  protected readonly wa = inject(WaSendService);
  protected readonly TID = TID;
  protected readonly WA_TID = WA_TID;
  protected readonly messageMax = REMINDER_MESSAGE_MAX;
  protected readonly tabIcons = TAB_ICONS;
  private readonly clock = injectCairoClock();

  /** query params (component input binding) */
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });
  readonly dateParam = input<string | undefined>(undefined, { alias: 'date' });
  readonly scopeParam = input<string | undefined>(undefined, { alias: 'scope' });

  readonly tabs = computed<RemindersTab[]>(() => (this.access.canSendDues() ? ['absence', 'due'] : ['absence']));
  readonly tab = computed<RemindersTab>(() => (this.tabParam() === 'due' && this.tabs().includes('due') ? 'due' : 'absence'));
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
  /** reminders sent from this screen: key → when, and whether it was recorded (until the list reloads from the server) */
  private readonly sent = signal<ReadonlyMap<string, SentMark>>(new Map());
  /** …and the ones this tab sent through the center's number (WaSendService; none while WhatsApp is not available) */
  private readonly allSent = computed<ReadonlyMap<string, SentMark>>(() => {
    const local = this.sent();
    const direct = this.wa.sentAt();
    if (!direct.size) return local;
    const all = new Map(local);
    for (const [key, at] of direct) if (!all.has(key)) all.set(key, { at, logged: true });
    return all;
  });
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
    return withSent(list, this.allSent());
  });
  readonly visible = computed(() => visibleItems(this.items(), this.unsentOnly()));
  readonly sentCount = computed(() => this.items().filter(isSent).length);
  /** the queue never waits on a number that asked to stop messages (nothing to send it: WaSendService) */
  readonly queue = computed(() => queueStatus(this.visible().filter((i) => !this.wa.isOptedOut(i.key)), this.selected()));
  readonly next = computed(() => this.queue().next);
  readonly selection = computed(() => selectionState(this.visible(), this.selected()));
  /** select-all checkbox value: null = some (Taiga shows a null model as indeterminate) */
  readonly allChecked = computed(() => ({ all: true, none: false, some: null })[this.selection()]);
  readonly selectable = computed(() => this.visible().some(canSend));

  constructor() {
    // the statuses of the messages this tab sent through the center's number (nothing while WhatsApp is not available)
    if (this.wa.available()) void this.wa.refresh();
    // …and of those sent through it from another tab or device, or automatically: the rows' lastWa (none = none any more)
    effect(() => {
      if (!this.wa.available()) return;
      const absences = this.absences.hasValue() ? this.absences.value() : null;
      const dues = this.dues.hasValue() ? this.dues.value() : null;
      untracked(() => {
        if (absences) this.wa.adopt(absences.map((r) => [reminderKey('absence', r.studentId, r.sessionId), r.lastWa] as const));
        if (dues) this.wa.adopt(dues.map((r) => [reminderKey('due', r.studentId), r.lastWa] as const));
      });
    });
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
  /** «إكمال الباقي»: the selected rows are done, walk every other unsent row. */
  clearSelection() {
    this.selected.set(new Set());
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
   * action), we record it. Marked sent right away so the queue moves on. The chat is already open when the log
   * answers, so a failed log keeps the row as sent, flagged «لم يُسجَّل», with a toast saying why.
   */
  send(item: ReminderItem, e?: Event) {
    if (!item.phone || !item.link || item.tooLong) {
      e?.preventDefault();
      return;
    }
    const at = new Date().toISOString();
    this.setSent(item.key, { at, logged: true });
    this.api.log({ kind: item.kind, studentId: item.studentId, phone: item.phone, message: item.message, ref: item.ref }).subscribe({
      next: (entry) => this.setSent(item.key, { at: entry.sentAt, logged: true }),
      error: (err) => {
        this.setSent(item.key, { at, logged: false });
        this.toast.error({ message: this.i18n.t('reminders.logError', { reason: this.toast.message(err) }) });
      },
    });
  }

  /**
   * «إرسال» of a kind sent through the center's WhatsApp Business number (WaSendService, mode `api`): no tab opens, the
   * row is marked sent and its status chip follows. A refusal falls back to the wa.me link + `send()` above, exactly
   * as before Phase 5 (except a number that asked to stop messages). The row's «إعادة الإرسال» of a failed message is
   * this same call (WaSendService sends it with `force`).
   */
  async sendDirect(item: ReminderItem) {
    if (!item.phone || !item.link || item.tooLong) return;
    const r = await this.wa.send(item, () => this.send(item));
    if (r === 'sent') this.setSent(item.key, { at: this.wa.delivery(item.key)?.at ?? new Date().toISOString(), logged: true });
  }

  /** Middle click opens the link in a new tab without a click event: record it too. */
  sendAux(item: ReminderItem, e: MouseEvent) {
    if (e.button === 1) this.send(item, e);
  }

  private setSent(key: string, mark: SentMark) {
    this.sent.set(new Map(this.sent()).set(key, mark));
  }

  /* ---------------------------------------------------------------- view helpers */

  protected sentToday(iso: string): boolean {
    return cairoNow(new Date(iso)).date === this.clock().date;
  }
  protected initials(name: string): string {
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('');
  }
}
