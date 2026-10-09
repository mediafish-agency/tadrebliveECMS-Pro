import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import type { PlatformKpiUnit } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { plotGeometry, type SeriesPoint } from './dashboard-figures';

/** viewBox of the plot; the SVG stretches to its box, the line keeps 2px (non-scaling stroke). */
const W = 300;
const H = 100;

/**
 * One measure over the last 90 days (a small multiple of the /admin dashboard): a 2px charcoal line over a 10% wash,
 * the latest day as a red end dot with its value direct-labeled above the plot, hairline gridlines at 0, half and the
 * clean maximum, and a crosshair + tooltip on hover (pointer or keyboard ← →). Plain SVG + HTML (no chart library):
 * the SVG mirrors in RTL so time runs in reading direction, the dots and the tooltip are HTML positioned by
 * percentage (round at any width). A visually hidden table carries every value for screen readers.
 */
@Component({
  selector: 'ecms-series-chart',
  imports: [...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'figure', '[attr.aria-label]': 'title()' },
  template: `
    <div class="head">
      <span class="title">{{ title() }}</span>
      @if (last(); as l) {
        <span class="latest">
          @switch (unit()) {
            @case ('egp') { {{ l.value | money }} }
            @case ('pct') { {{ l.value | num: 1 : 'percent' }} }
            @default { {{ l.value | num }} }
          }
        </span>
      }
    </div>
    @if (points().length) {
      <div class="plot" tabindex="0" role="group" [attr.aria-label]="title()" (pointermove)="onPointer($event)" (pointerleave)="hover.set(null)"
           (keydown.arrowleft)="step($event, -1)" (keydown.arrowright)="step($event, 1)" (blur)="hover.set(null)">
        <svg class="svg" [attr.viewBox]="viewBox" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <line class="grid" x1="0" [attr.x2]="w" y1="0.5" y2="0.5" />
          <line class="grid" x1="0" [attr.x2]="w" [attr.y1]="h / 2" [attr.y2]="h / 2" />
          <line class="base" x1="0" [attr.x2]="w" [attr.y1]="h - 0.5" [attr.y2]="h - 0.5" />
          <path class="area" [attr.d]="geo().area" />
          <path class="line" [attr.d]="geo().line" />
        </svg>
        <span class="tick top" aria-hidden="true">
          @switch (unit()) { @case ('egp') { {{ geo().max | money }} } @default { {{ geo().max | num }} } }
        </span>
        @if (hoverPoint(); as hp) {
          <span class="cross" [style.inset-inline-start.%]="hp.x" aria-hidden="true"></span>
          <span class="dot" [style.inset-inline-start.%]="hp.x" [style.inset-block-start.%]="hp.y" aria-hidden="true"></span>
          <span class="tip" [class.flip]="hp.x > 60" [style.inset-inline-start.%]="hp.x > 60 ? null : hp.x"
                [style.inset-inline-end.%]="hp.x > 60 ? 100 - hp.x : null" role="status">
            <span class="tip-day">{{ hp.p.day | appDate }}</span>
            <span class="tip-value">
              @switch (unit()) {
                @case ('egp') { {{ hp.p.value | money }} }
                @case ('pct') { {{ hp.p.value | num: 1 : 'percent' }} }
                @default { {{ hp.p.value | num }} }
              }
            </span>
          </span>
        } @else if (endPoint(); as ep) {
          <span class="dot end" [style.inset-inline-start.%]="ep.x" [style.inset-block-start.%]="ep.y" aria-hidden="true"></span>
        }
      </div>
      <div class="axis" aria-hidden="true">
        <span>{{ points()[0]!.day | appDate }}</span>
        <span>{{ last()!.day | appDate }}</span>
      </div>
    } @else {
      <div class="none">{{ emptyText() }}</div>
    }
    <table class="sr-only">
      <caption>{{ title() }}</caption>
      <tbody>
        @for (p of points(); track p.day) {
          <tr><th scope="row">{{ p.day | appDate }}</th><td>@if (unit() === 'egp') { {{ p.value | money }} } @else { {{ p.value | num }} }</td></tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; position: relative; }
    .head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-2); min-inline-size: 0; }
    .title { color: var(--ecms-text-2); font: var(--ecms-font-label); min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .latest { color: var(--ecms-text); font: var(--ecms-font-heading); white-space: nowrap; }
    .plot { position: relative; block-size: 112px; outline: none; border-radius: var(--ecms-radius-s); touch-action: pan-y; }
    .plot:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 4px; }
    .svg { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; overflow: visible; transform: scaleX(var(--tui-inline, 1)); }
    .grid, .base { stroke: var(--ecms-border); stroke-width: 1px; vector-effect: non-scaling-stroke; }
    .base { stroke: var(--ecms-border-strong); }
    .area { fill: var(--ecms-ink); opacity: 0.1; }
    .line { fill: none; stroke: var(--ecms-ink); stroke-width: 2px; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
    .tick { position: absolute; inset-block-start: -2px; inset-inline-start: 4px; padding-inline: 4px; background: var(--ecms-surface);
      color: var(--ecms-text-3); font: var(--ecms-font-caption); font-variant-numeric: tabular-nums; transform: translateY(-50%); }
    .cross { position: absolute; inset-block: 0; inline-size: 1px; background: var(--ecms-border-strong); pointer-events: none; }
    .dot {
      position: absolute; inline-size: 10px; block-size: 10px; margin-inline-start: -5px; margin-block-start: -5px; border-radius: 50%;
      background: var(--ecms-ink); box-shadow: 0 0 0 2px var(--ecms-surface); pointer-events: none;
    }
    .dot.end { background: var(--ecms-signal); }
    .tip {
      position: absolute; inset-block-start: -8px; z-index: 1; transform: translateY(-100%); margin-inline-start: 8px;
      display: flex; flex-direction: column; gap: 2px; padding: 6px 10px; border-radius: var(--ecms-radius-s);
      background: var(--ecms-overlay); box-shadow: var(--ecms-elevation-3); pointer-events: none; white-space: nowrap;
    }
    .tip.flip { margin-inline: 0 8px; }
    .tip-day { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .tip-value { color: var(--ecms-text); font-weight: 600; font-variant-numeric: tabular-nums; }
    .axis { display: flex; justify-content: space-between; color: var(--ecms-text-3); font: var(--ecms-font-caption); font-variant-numeric: tabular-nums; }
    .none { display: grid; place-items: center; block-size: 112px; color: var(--ecms-text-3); font: var(--ecms-font-caption);
      border: 1px dashed var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class SeriesChart {
  readonly title = input.required<string>();
  readonly points = input<SeriesPoint[]>([]);
  readonly unit = input<PlatformKpiUnit>('count');
  readonly emptyText = input('');

  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly w = W;
  protected readonly h = H;
  protected readonly viewBox = `0 0 ${W} ${H}`;
  protected readonly hover = signal<number | null>(null);
  protected readonly geo = computed(() => plotGeometry(this.points(), W, H));
  protected readonly last = computed(() => this.points().at(-1) ?? null);
  protected readonly endPoint = computed(() => this.at(this.points().length - 1));
  protected readonly hoverPoint = computed(() => {
    const i = this.hover();
    return i === null ? null : this.at(i);
  });

  /** % position of point i inside the plot (x from the inline start, y from the top) */
  private at(i: number): { x: number; y: number; p: SeriesPoint } | null {
    const xy = this.geo().xy[i];
    const p = this.points()[i];
    return xy && p ? { x: (xy.x / W) * 100, y: (xy.y / H) * 100, p } : null;
  }

  protected onPointer(e: PointerEvent): void {
    const el = e.currentTarget as HTMLElement;
    const n = this.points().length;
    if (!n) return;
    const r = el.getBoundingClientRect();
    const rtl = getComputedStyle(this.host.nativeElement).direction === 'rtl';
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
    const pos = rtl ? 1 - frac : frac;
    this.hover.set(Math.round(pos * (n - 1)));
  }

  /** ← → walk the days (in reading direction: → is later in English, earlier in Arabic) */
  protected step(e: Event, by: -1 | 1): void {
    e.preventDefault();
    const n = this.points().length;
    if (!n) return;
    const rtl = getComputedStyle(this.host.nativeElement).direction === 'rtl';
    const delta = rtl ? -by : by;
    const cur = this.hover() ?? n - 1;
    this.hover.set(Math.min(n - 1, Math.max(0, cur + delta)));
  }
}
