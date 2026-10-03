import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, toLatinDigits } from '@ecms/shared';
import { NumPipe } from '../../core/i18n/pipes';
import { ListStore } from '../list/list-store';

/** «1-80 / 230» with prev/next; click the range to type another one (e.g. 1-200). */
@Component({
  selector: 'ecms-pager',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslocoDirective, NumPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: inline-flex; align-items: center; gap: 2px; white-space: nowrap; }
    .range { border: 0; background: transparent; font: inherit; color: var(--mat-sys-on-surface); cursor: text;
      padding-inline: 6px; block-size: 32px; border-radius: 8px; font-variant-numeric: tabular-nums; }
    .range.static { cursor: default; display: inline-flex; align-items: center; }
    button.range:hover, button.range:focus-visible { background: var(--mat-sys-surface-container-high); outline: none; }
    .total { color: var(--mat-sys-on-surface-variant); }
    input { inline-size: 9ch; block-size: 28px; border: 1px solid var(--mat-sys-primary); border-radius: 6px; text-align: center;
      font: inherit; background: var(--mat-sys-surface); color: var(--mat-sys-on-surface); direction: ltr; }
  `,
  template: `
    <ng-container *transloco="let t">
      @if (editing()) {
        <input #edit [value]="store.rangeFrom() + '-' + store.rangeTo()" [attr.aria-label]="t('engine.cp.pageRange')"
          (keydown.enter)="commit($event)" (keydown.escape)="editing.set(false)" (blur)="commit($event)" />
        <span class="total">/ <bdi>{{ store.total() | num }}</bdi></span>
      } @else if (store.grouped()) {
        <span class="range static" [attr.data-testid]="tid.cp.pager"><bdi dir="ltr" class="total" [attr.data-testid]="tid.list.total">{{ store.total() | num }}</bdi></span>
      } @else {
        <button type="button" class="range" [attr.data-testid]="tid.cp.pager" [attr.aria-label]="t('engine.cp.pageRange')" (click)="startEdit()">
          <bdi dir="ltr">{{ store.rangeFrom() | num }}-{{ store.rangeTo() | num }} <span class="total">/ <span [attr.data-testid]="tid.list.total">{{ store.total() | num }}</span></span></bdi>
        </button>
      }
      @if (!store.grouped()) {
      <button mat-icon-button type="button" [disabled]="store.total() <= store.limit()" [attr.aria-label]="t('engine.cp.prev')" [matTooltip]="t('engine.cp.prev')"
        [attr.data-testid]="tid.cp.prev" (click)="store.prev()">
        <mat-icon class="rtl-flip">chevron_left</mat-icon>
      </button>
      <button mat-icon-button type="button" [disabled]="store.total() <= store.limit()" [attr.aria-label]="t('engine.cp.next')" [matTooltip]="t('engine.cp.next')"
        [attr.data-testid]="tid.cp.next" (click)="store.next()">
        <mat-icon class="rtl-flip">chevron_right</mat-icon>
      </button>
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
