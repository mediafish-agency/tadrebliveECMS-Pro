import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TID, canManageStock, classifyScan, type InvCountDto, type InvCountLineDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { InventoryApi } from '../inventory-api';
import { changedLines, countedText, filterLines, parseCounted, scanIntoDraft } from './count-draft';

/**
 * /books/counts/:id — one stock count «الجرد». Open: each item's expected quantity (what was on hand when it was opened)
 * and a box for what is on the shelf (empty = not counted: left as it is); a scan of an item's barcode adds one copy to
 * its line; «حفظ» keeps the counted boxes, «ترحيل الجرد» saves them and posts each counted line as a `count` move of
 * counted − on hand NOW, «إلغاء الجرد» closes it without a move. Posted or cancelled: read-only, with the posted
 * differences. A count below what ready orders hold sends the newest of them back to «في انتظار البضاعة»: the answer of
 * «ترحيل الجرد» lists them (requeuedOrders), shown until the page is left.
 */
@Component({
  selector: 'ecms-inv-count-page',
  imports: [
    RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiNotification, TuiSkeleton, TuiTextfield, PageHeader,
    EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('inventory')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.inv.count(countId() ?? 0)">
      <ecms-page-header [title]="t('inventory.counts.one', { id: countId() ?? '' })" [subtitle]="subtitle()">
        <a tuiButton appearance="flat" size="s" iconStart="@tui.arrow-left" class="rtl-flip-icon" routerLink="/books/counts">{{ t('inventory.counts.back') }}</a>
        @if (open() && canManage()) {
          <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.x" (click)="cancel()" [disabled]="busy()"
                  [attr.data-testid]="TID.inv.countCancel">{{ t('inventory.counts.cancel') }}</button>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.save" (click)="save()" [disabled]="!dirty() || invalid()"
                  [loading]="busy() === 'save'" [attr.data-testid]="TID.inv.countSave">{{ t('inventory.counts.save') }}</button>
          <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.check-check" (click)="post()" [disabled]="invalid() || !!busy()"
                  [loading]="busy() === 'post'" [attr.data-testid]="TID.inv.countPost">{{ t('inventory.counts.post') }}</button>
        }
      </ecms-page-header>

      @if (error()) {
        <div class="card"><ecms-empty-state icon="clipboard-x" [title]="t('inventory.counts.notFound')" message="" /></div>
      } @else if (count(); as c) {
        <div class="card head">
          <span class="state" [attr.data-state]="c.state" [attr.data-testid]="TID.inv.countState">{{ t('inventory.counts.state.' + c.state) }}</span>
          <span>{{ t('inventory.counts.openedAt') }}: {{ c.createdAt | appDate: 'datetime' }}@if (c.createdBy) { · <bdi>{{ c.createdBy }}</bdi> }</span>
          @if (c.postedAt) { <span>{{ t('inventory.counts.postedAt') }}: {{ c.postedAt | appDate: 'datetime' }}</span> }
          @if (c.note) { <span class="note"><bdi>{{ c.note }}</bdi></span> }
          <span class="progress">{{ t('inventory.counts.progress', { n: (countedCount() | num), total: (c.lines.length | num) }) }}</span>
        </div>

        @if (open()) {
          <div tuiNotification appearance="info" size="s" icon="@tui.info">{{ t('inventory.counts.hint') }}</div>
        }
        @if (requeued()) {
          <div tuiNotification appearance="warning" size="s" icon="@tui.triangle-alert" role="status" [attr.data-testid]="TID.inv.countRequeued">
            {{ t('inventory.counts.requeued', { orders: requeued() }) }}
          </div>
        }

        <div class="card">
          <form class="scan" (submit)="$event.preventDefault(); scan()">
            <tui-textfield class="grow" iconStart="@tui.scan-line">
              <label tuiLabel>{{ t(open() ? 'inventory.counts.scan' : 'inventory.counts.filter') }}</label>
              <input tuiInput autocomplete="off" dir="auto" [value]="filter()" (input)="filter.set($any($event.target).value)" />
            </tui-textfield>
          </form>
          @if (scanMiss()) { <p class="msg bad" role="status">{{ t('inventory.counts.scanMiss', { code: scanMiss() }) }}</p> }
          <div class="table-wrap">
            <table class="lines">
              <thead>
                <tr>
                  <th>{{ t('inventory.common.item') }}</th><th class="n">{{ t('inventory.counts.expected') }}</th><th class="n">{{ t('inventory.counts.counted') }}</th>
                  @if (!open()) { <th class="n">{{ t('inventory.counts.delta') }}</th> }
                </tr>
              </thead>
              <tbody>
                @for (l of shown(); track l.id) {
                  <tr [class.hit]="l.id === lastHit()" [class.invalid]="lineInvalid(l)" [attr.data-testid]="TID.inv.countLine(l.id)">
                    <td><bdi class="strong">{{ l.name }}</bdi><br /><small><bdi dir="ltr" class="num">{{ l.barcode }}</bdi></small></td>
                    <td class="n num">{{ l.expected | num }}</td>
                    <td class="n">
                      @if (open() && canManage()) {
                        <input class="cell" inputmode="numeric" dir="ltr" maxlength="7" [value]="text(l)" [attr.aria-label]="t('inventory.counts.counted')"
                               (input)="edit(l, $any($event.target).value)" [attr.data-testid]="TID.inv.countQty(l.id)" />
                      } @else {
                        <span class="num">{{ l.counted === null ? '—' : (l.counted | num) }}</span>
                      }
                    </td>
                    @if (!open()) {
                      <td class="n num" [class.in]="(l.delta ?? 0) > 0" [class.out]="(l.delta ?? 0) < 0">
                        @if (l.delta === null) { — } @else { <bdi dir="ltr">{{ l.delta > 0 ? '+' : '' }}{{ l.delta | num }}</bdi> }
                      </td>
                    }
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="muted">{{ t('inventory.counts.noLines') }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      } @else {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      }
    </section>
  `,
  styles: `
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .head { flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-4); font-size: 13px; color: var(--ecms-text-2); }
    .state { font-weight: 700; color: var(--ecms-text); padding: 2px 8px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2); }
    .state[data-state='draft'] { background: var(--ecms-warn-bg); }
    .state[data-state='posted'] { background: var(--ecms-ok-bg); }
    .progress { margin-inline-start: auto; font-weight: 600; color: var(--ecms-text); }
    .scan { display: flex; align-items: flex-end; gap: var(--ecms-space-2); }
    .grow { flex: 1; }
    .msg { margin: 0; font-size: 13px; }
    .msg.bad { color: var(--ecms-bad); }
    .table-wrap { overflow-x: auto; }
    .lines { inline-size: 100%; border-collapse: collapse; font-size: 14px; }
    .lines th, .lines td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: middle; }
    .lines th { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .lines .n { text-align: end; }
    .lines small { color: var(--ecms-text-3); }
    .lines tr.hit { background: var(--ecms-ok-bg); }
    .lines tr.invalid .cell { border-color: var(--ecms-bad); }
    .lines .in { color: var(--ecms-ok); }
    .lines .out { color: var(--ecms-bad); }
    .strong { font-weight: 600; }
    .cell { inline-size: 6rem; block-size: 36px; padding-inline: 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; text-align: end; }
    .muted { color: var(--ecms-text-2); }
    .sk { display: block; block-size: 200px; border-radius: var(--ecms-radius-l); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CountPage {
  private api = inject(InventoryApi);
  private auth = inject(AuthService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route param */
  readonly id = input.required<string>();
  protected readonly countId = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  readonly count = signal<InvCountDto | null>(null);
  readonly error = signal(false);
  /** what the user typed, by line id */
  readonly draft = signal<Readonly<Record<number, string>>>({});
  readonly filter = signal('');
  readonly lastHit = signal<number | null>(null);
  readonly scanMiss = signal<string | null>(null);
  readonly busy = signal<'save' | 'post' | 'cancel' | null>(null);

  readonly canManage = computed(() => canManageStock(this.auth.user()));
  readonly open = computed(() => this.count()?.state === 'draft');
  readonly shown = computed(() => filterLines(this.count()?.lines ?? [], classifyScan(this.filter()).kind === 'item' ? '' : this.filter()));
  readonly changes = computed(() => changedLines(this.count()?.lines ?? [], this.draft()));
  readonly invalid = computed(() => this.changes() === null);
  readonly dirty = computed(() => (this.changes() ?? []).length > 0);
  readonly countedCount = computed(() => (this.count()?.lines ?? []).filter((l) => typeof parseCounted(countedText(l, this.draft())) === 'number').length);
  protected readonly subtitle = computed(() => this.count()?.note ?? '');
  /** the orders «ترحيل الجرد» sent back to waiting (only in its answer) */
  protected readonly requeued = computed(() => (this.count()?.requeuedOrders ?? []).join(this.i18n.lang() === 'ar' ? '، ' : ', '));

  constructor() {
    effect(() => {
      const id = this.countId();
      this.i18n.lang(); // the item names come in the request's language
      untracked(() => void this.load(id));
    });
  }

  private async load(id: number | null) {
    if (!id) {
      this.error.set(true);
      return;
    }
    try {
      this.count.set(await firstValueFrom(this.api.count(id)));
      this.error.set(false);
    } catch (e) {
      if (!this.count()) this.error.set(true);
      this.toast.error(e);
    }
  }

  protected text(l: InvCountLineDto): string {
    return countedText(l, this.draft());
  }

  protected lineInvalid(l: InvCountLineDto): boolean {
    const raw = this.draft()[l.id];
    return raw !== undefined && parseCounted(raw) === undefined;
  }

  edit(l: InvCountLineDto, value: string) {
    this.draft.update((d) => ({ ...d, [l.id]: value }));
  }

  /** Enter in the box: a scanned barcode adds one copy to its line (open counts); any other text only filters. */
  scan() {
    const s = classifyScan(this.filter());
    if (s.kind !== 'item' || !this.open() || !this.canManage()) return;
    const r = scanIntoDraft(this.count()?.lines ?? [], this.draft(), s.code);
    this.filter.set('');
    if (!r) {
      this.scanMiss.set(s.code);
      return;
    }
    this.scanMiss.set(null);
    this.draft.set(r.draft);
    this.lastHit.set(r.lineId);
  }

  async save(): Promise<boolean> {
    const id = this.countId();
    const lines = this.changes();
    if (!id || !lines || this.busy()) return false;
    if (!lines.length) return true;
    this.busy.set('save');
    try {
      this.count.set(await firstValueFrom(this.api.saveCount(id, { lines })));
      this.draft.set({});
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  async post() {
    const id = this.countId();
    if (!id || this.invalid() || this.busy()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('inventory.counts.postTitle'), message: this.i18n.t('inventory.counts.postBody', { n: this.countedCount() }),
      confirmText: this.i18n.t('inventory.counts.post'), icon: 'check-check',
    });
    if (!ok || !(await this.save())) return;
    this.busy.set('post');
    try {
      this.count.set(await firstValueFrom(this.api.postCount(id)));
      this.toast.success(this.i18n.t('inventory.counts.posted'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }

  async cancel() {
    const id = this.countId();
    if (!id || this.busy()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('inventory.counts.cancelTitle'), message: this.i18n.t('inventory.counts.cancelBody'),
      confirmText: this.i18n.t('inventory.counts.cancel'), danger: true, icon: 'x',
    });
    if (!ok) return;
    this.busy.set('cancel');
    try {
      this.count.set(await firstValueFrom(this.api.cancelCount(id)));
      this.draft.set({});
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }
}
