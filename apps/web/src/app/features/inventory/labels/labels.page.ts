import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, computed, effect, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import type { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiSegmented, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { INV_LIMITS, LABEL_LAYOUTS, TID, type LabelItem, type LabelLayout } from '@ecms/shared';
import { PageTitle } from '../../../core/layout/page-title.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../../shared/ui/empty-state';
import { printWhenReady } from '../../payments/receipt-print';
import { InventoryApi } from '../inventory-api';
import { eanText, labelBarcode } from './ean13';
import { LABEL_MM, expandCopies, isLabelLayout, labelsPageCss, paginateLabels, parseCopies, parseLabelIds } from './label-layout';

const LAYOUT_KEY = 'ecms.labels.layout';
const PAGE_STYLE_ID = 'ecms-labels-page';

function savedLayout(): LabelLayout | null {
  try {
    const v = localStorage.getItem(LAYOUT_KEY);
    return isLabelLayout(v) ? v : null;
  } catch {
    return null;
  }
}

/** One printed label: the item, its barcode image (null = the digits only) and the digits. */
interface PrintedLabel {
  item: LabelItem;
  barcode: { src: string; modules: number } | null;
  digits: string;
}

/**
 * /print/labels?ids=1,2&copies=n&layout=a4|thermal50x25|thermal40x30 (staff, no shell; inv-item:read): «طباعة الملصقات»
 * of the items — the name, the price and the barcode (EAN-13 / EAN-8 for ISBN, EAN and internal codes, Code 128 for any
 * other) with its digits — on an A4 sheet of 24 or one label per page on a label printer's roll. Never prints by itself
 * (a label printer is chosen in the print dialog).
 */
@Component({
  selector: 'ecms-labels-page',
  imports: [RouterLink, TuiButton, TuiIcon, TuiSegmented, TuiSkeleton, TranslocoDirective, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <nav class="toolbar no-print" [attr.aria-label]="t('inventory.labels.toolbar')" [attr.data-testid]="TID.inv.labelsPage">
        <a tuiButton appearance="flat" size="m" iconStart="@tui.arrow-left" class="rtl-flip-icon back" [routerLink]="backLink()">
          {{ t('inventory.labels.back') }}
        </a>
        <div class="title">
          <h1>{{ t('inventory.labels.title') }}</h1>
          @if (labels().length) { <p class="sub">{{ t('inventory.labels.count', { n: (labels().length | num) }) }}</p> }
        </div>
        <div class="controls">
          <tui-segmented size="m" class="layouts" [activeItemIndex]="layoutIndex()" (activeItemIndexChange)="setLayout(layouts[$event]!)"
                         [attr.data-testid]="TID.inv.labelsLayout">
            @for (l of layouts; track l) {
              <button type="button" [attr.data-testid]="TID.inv.labelsLayoutOption(l)" [attr.aria-pressed]="layout() === l">
                {{ t('inventory.labels.layout.' + l) }}
              </button>
            }
          </tui-segmented>
          <label class="copies">
            <span>{{ t('inventory.labels.copies') }}</span>
            <input type="number" inputmode="numeric" min="1" [max]="copiesMax" dir="ltr" [value]="copies()"
                   (change)="setCopies($any($event.target).value)" [attr.data-testid]="TID.inv.labelsCopies" />
          </label>
          <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" (click)="print()" [disabled]="!pages().length"
                  [attr.data-testid]="TID.inv.labelsPrint">{{ t('inventory.labels.print') }}</button>
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.languages" (click)="i18n.toggle()">
            {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
          </button>
        </div>
        <p class="hint"><tui-icon icon="@tui.info" aria-hidden="true" />{{ t('inventory.labels.hint.' + layout()) }}</p>
      </nav>

      @if (error(); as e) {
        <div class="state" tuiTheme="light"><ecms-empty-state icon="tag" [title]="t('inventory.labels.error.' + e)" message="" /></div>
      } @else if (res.hasValue()) {
        @if (!labels().length) {
          <div class="state" tuiTheme="light"><ecms-empty-state icon="tag" [title]="t('inventory.labels.empty')" message="" /></div>
        } @else {
          <div class="stage" [attr.data-layout]="layout()">
            @for (page of pages(); track $index; let p = $index) {
              <section [class.sheet]="layout() === 'a4'" [class.roll]="layout() !== 'a4'" [style.--label-w.mm]="size().w" [style.--label-h.mm]="size().h">
                @for (l of page; track $index; let i = $index) {
                  <div class="label" [attr.data-testid]="TID.inv.label(p * perPage() + i)">
                    <bdi class="name" dir="auto">{{ l.item.name }}</bdi>
                    @if (l.item.price > 0) { <span class="price">{{ l.item.price | money }}</span> }
                    @if (l.barcode; as b) { <img class="bars" [src]="b.src" alt="" /> }
                    <bdi class="digits" dir="ltr">{{ l.digits }}</bdi>
                  </div>
                }
              </section>
            }
          </div>
        }
      } @else if (ids().length) {
        <div class="state skeleton" tuiTheme="light" aria-busy="true"><span class="sk" [tuiSkeleton]="true">—</span></div>
      }
    </ng-container>
  `,
  styles: `
    :host {
      display: block; min-block-size: 100dvh; padding: var(--ecms-space-4) var(--ecms-space-4) var(--ecms-space-7);
      background-color: var(--ecms-canvas);
      background-image: radial-gradient(circle at 1px 1px, var(--ecms-border) 1px, transparent 0);
      background-size: 22px 22px;
    }
    .toolbar {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-4);
      max-inline-size: 1100px; margin: 0 auto var(--ecms-space-5); padding: var(--ecms-space-3) var(--ecms-space-4);
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .back { justify-self: start; }
    .title { min-inline-size: 0; }
    h1 { margin: 0; font: var(--ecms-font-heading); }
    .sub { margin: 2px 0 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ecms-space-2); }
    .copies { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2);
      input { inline-size: 5rem; block-size: 40px; padding-inline: 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
        background: var(--ecms-surface); color: var(--ecms-text); font: inherit; font-size: 14px; } }
    .hint { grid-column: 1 / -1; display: flex; align-items: center; gap: 6px; margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); } }
    .state { inline-size: 100%; max-inline-size: 560px; margin-inline: auto; padding: var(--ecms-space-4); background: var(--ecms-surface);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-2); }
    .sk { display: block; block-size: 160px; border-radius: var(--ecms-radius-m); }

    .stage { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-5); overflow-x: auto; }
    .stage:not([data-layout='a4']) { flex-direction: row; flex-wrap: wrap; justify-content: center; }
    /* the A4 sheet: 3 × 8 labels of 70 × 37 mm, edge to edge, centred */
    .sheet {
      flex: none; box-sizing: border-box; inline-size: 210mm; block-size: 296.8mm; padding: 0.4mm 0; background: #fff;
      box-shadow: var(--ecms-elevation-2); display: grid; grid-template-columns: repeat(3, var(--label-w)); grid-auto-rows: var(--label-h);
      justify-content: center; align-content: start;
    }
    .roll { flex: none; inline-size: var(--label-w); block-size: var(--label-h); overflow: hidden; background: #fff; box-shadow: var(--ecms-elevation-2); }
    .label {
      box-sizing: border-box; inline-size: var(--label-w); block-size: var(--label-h); overflow: hidden; padding: 1.2mm 1.5mm;
      display: flex; flex-direction: column; align-items: center; justify-content: space-between; gap: 0.4mm; text-align: center;
      font-size: 8pt; line-height: 1.2; color: #000;
    }
    .sheet .label { outline: 1px dashed #d4d4d8; outline-offset: -0.5px; }
    .name { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-weight: 700; max-inline-size: 100%; }
    .price { font-weight: 700; font-size: 9pt; }
    .bars { inline-size: 90%; block-size: 40%; min-block-size: 0; flex: 1 1 auto; object-fit: fill; image-rendering: pixelated; }
    .digits { font-family: ui-monospace, monospace; font-size: 7.5pt; letter-spacing: 0.04em; }
    .stage:not([data-layout='a4']) .name { -webkit-line-clamp: 1; font-size: 7pt; }

    @media print {
      :host { background: none; padding: 0; min-block-size: 0; }
      .no-print { display: none !important; }
      .stage { display: block; overflow: visible; padding: 0; gap: 0; }
      .sheet, .roll { box-shadow: none; margin: 0; }
      .sheet + .sheet, .roll + .roll { break-before: page; }
      .sheet .label { outline: none; }
    }
    @media (max-width: 719.98px) {
      :host { padding-inline: var(--ecms-space-2); }
      .toolbar { grid-template-columns: minmax(0, 1fr); padding: var(--ecms-space-3); }
      .controls { justify-content: flex-start; }
      .stage { align-items: flex-start; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LabelsPage {
  private api = inject(InventoryApi);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly layouts = LABEL_LAYOUTS;
  protected readonly copiesMax = INV_LIMITS.copiesMax;

  /** query params */
  readonly idsParam = input<string | undefined>(undefined, { alias: 'ids' });
  readonly copiesParam = input<string | undefined>(undefined, { alias: 'copies' });
  readonly layoutParam = input<string | undefined>(undefined, { alias: 'layout' });

  private readonly chosenLayout = signal<LabelLayout | null>(null);
  private readonly chosenCopies = signal<number | null>(null);
  readonly layout = computed<LabelLayout>(() => {
    const p = this.layoutParam();
    return this.chosenLayout() ?? (isLabelLayout(p) ? p : (savedLayout() ?? 'a4'));
  });
  protected readonly layoutIndex = computed(() => LABEL_LAYOUTS.indexOf(this.layout()));
  readonly copies = computed(() => this.chosenCopies() ?? parseCopies(this.copiesParam()));
  readonly ids = computed(() => parseLabelIds(this.idsParam()));
  protected readonly size = computed(() => LABEL_MM[this.layout()]);
  protected readonly perPage = computed(() => (this.layout() === 'a4' ? 24 : 1));

  readonly res = rxResource({
    params: () => (this.ids().length ? { ids: this.ids(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.labels(params.ids),
  });
  readonly error = computed<'notFound' | 'forbidden' | 'failed' | null>(() => {
    if (!this.ids().length) return 'notFound';
    const e = this.res.error() as HttpErrorResponse | undefined;
    if (!e) return null;
    return e.status === 403 ? 'forbidden' : e.status === 422 || e.status === 404 ? 'notFound' : 'failed';
  });
  /** each item `copies` times, its barcode drawn once */
  readonly labels = computed<PrintedLabel[]>(() => {
    const items = this.res.hasValue() ? this.res.value() : [];
    const drawn = items.map((item) => ({ item, barcode: labelBarcode(item.barcode, item.barcodeType), digits: eanText(item.barcode) }));
    return expandCopies(drawn, this.copies());
  });
  readonly pages = computed(() => paginateLabels(this.labels(), this.layout()));
  protected readonly backLink = computed(() => (this.ids().length === 1 ? `/m/inv-item/${this.ids()[0]}` : '/m/inv-item'));

  constructor() {
    inject(PageTitle).setKey('inventory.labels.title');
    effect(() => {
      let el = this.doc.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null;
      if (!el) {
        el = this.doc.createElement('style');
        el.id = PAGE_STYLE_ID;
        this.doc.head.appendChild(el);
      }
      el.textContent = labelsPageCss(this.layout());
    });
    inject(DestroyRef).onDestroy(() => this.doc.getElementById(PAGE_STYLE_ID)?.remove());
  }

  setLayout(l: LabelLayout) {
    this.chosenLayout.set(l);
    try {
      localStorage.setItem(LAYOUT_KEY, l);
    } catch {
      /* private window: the choice lasts for this page only */
    }
  }

  setCopies(raw: string) {
    this.chosenCopies.set(parseCopies(raw));
  }

  /** The print dialog once the fonts and every barcode image are ready. Never automatic. */
  print() {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('.stage'));
  }
}
