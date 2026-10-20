import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, toLatinDigits } from '@ecms/shared';
import { NumPipe } from '../../core/i18n/pipes';
import { ListStore } from '../list/list-store';

/** «1-80 / 230» with prev/next (Taiga icon buttons); click the range to type another one (e.g. 1-200). */
@Component({
  selector: 'ecms-pager',
  imports: [TuiButton, TuiHint, TranslocoDirective, NumPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: inline-flex; align-items: center; gap: 2px; white-space: nowrap; }
    .range {
      display: inline-flex; align-items: center; block-size: 32px; padding-inline: 8px; border: 0; border-radius: var(--ecms-radius-s);
      background: transparent; color: var(--ecms-text); font: inherit; font-weight: 500; cursor: text; font-variant-numeric: tabular-nums;
      transition: background var(--ecms-dur) var(--ecms-ease);
    }
    .range.static { cursor: default; }
    button.range:hover { background: var(--ecms-surface-3); }
    button.range:focus-visible { background: var(--ecms-surface-3); outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .total { color: var(--ecms-text-2); font-weight: 400; }
    input {
      inline-size: 10ch; block-size: 32px; padding-inline: 6px; border: 1px solid var(--tui-border-focus); border-radius: var(--ecms-radius-s);
      text-align: center; font: inherit; font-variant-numeric: tabular-nums; background: var(--ecms-surface); color: var(--ecms-text); direction: ltr;
      outline: none; box-shadow: 0 0 0 1px var(--tui-border-focus);
    }
    /* phones: 40px touch targets */
    @media (max-width: 599.98px) {
      .range, input { block-size: 40px; }
      [tuiIconButton] { --t-size: var(--tui-height-m); }
    }
  `,
  template: `
    <ng-container *transloco="let t">
      @if (editing()) {
        <input #edit inputmode="numeric" [value]="store.rangeFrom() + '-' + store.rangeTo()" [attr.aria-label]="t('engine.cp.pageRange')"
          (keydown.enter)="commit($event)" (keydown.escape)="editing.set(false)" (blur)="commit($event)" />
        <span class="range static total">/&nbsp;<bdi>{{ store.total() | num }}</bdi></span>
      } @else if (store.grouped()) {
        <span class="range static" [attr.data-testid]="tid.cp.pager"><bdi dir="ltr" class="total" [attr.data-testid]="tid.list.total">{{ store.total() | num }}</bdi></span>
      } @else {
        <!-- named by what it does, then the range it shows (WCAG 2.5.3: no aria-label that leaves the visible text out);
             the total stays the button's last number (e2e/helpers/ui.ts readCount) -->
        <button type="button" class="range" [attr.data-testid]="tid.cp.pager" [tuiHint]="t('engine.cp.pageRange')"
          (click)="startEdit()">
          <span class="sr-only">{{ t('engine.cp.pageRange') }}</span>
          <bdi dir="ltr">{{ store.rangeFrom() | num }}-{{ store.rangeTo() | num }} <span class="total">/ <span [attr.data-testid]="tid.list.total">{{ store.total() | num }}</span></span></bdi>
        </button>
      }
      @if (!store.grouped()) {
        <button tuiIconButton type="button" appearance="flat" size="s" class="rtl-flip" iconStart="@tui.chevron-left"
          [disabled]="store.total() <= store.limit()" [attr.data-testid]="tid.cp.prev" (click)="store.prev()">{{ t('engine.cp.prev') }}</button>
        <button tuiIconButton type="button" appearance="flat" size="s" class="rtl-flip" iconStart="@tui.chevron-right"
          [disabled]="store.total() <= store.limit()" [attr.data-testid]="tid.cp.next" (click)="store.next()">{{ t('engine.cp.next') }}</button>
      }
    </ng-container>
  `,
})
export class Pager {
  protected readonly store = inject(ListStore);
  protected readonly tid = TID;
  protected readonly editing = signal(false);
  private readonly edit = viewChild<ElementRef<HTMLInputElement>>('edit');

  protected startEdit(): void {
    this.editing.set(true);
    queueMicrotask(() => this.edit()?.nativeElement.select());
  }

  protected commit(e: Event): void {
    if (!this.editing()) return;
    const raw = toLatinDigits((e.target as HTMLInputElement).value).replace(/\s/g, '');
    const m = /^(\d+)(?:-(\d+))?$/.exec(raw);
    if (m) {
      const from = Number(m[1]);
      const to = m[2] ? Number(m[2]) : from + this.store.limit() - 1;
      this.store.setRange(from, to);
    }
    this.editing.set(false);
  }
}
