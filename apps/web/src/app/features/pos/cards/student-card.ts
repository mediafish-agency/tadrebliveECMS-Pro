import {
  ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, afterRenderEffect, computed, inject, input, linkedSignal, viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type StudentCardData, type StudentCardsResponse } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { NAME_PT, nameFontPt } from './card-layout';
import { cardQr } from './card-qr';
import { barcodeWidthMm, code128 } from './code128';

/**
 * One printed student card «بطاقة الطالب» (presentational): CR80, 85.6 × 54 mm. The center's logo and name, the student's
 * name (shrunk until it fits two lines), the code (LTR) and the grade, an 18 mm QR and a 55 × 10 mm Code 128 barcode, both
 * holding the bare code. Pure black on white: it prints the same on a laser sheet and on a PVC card printer.
 */
@Component({
  selector: 'ecms-student-card',
  imports: [TranslocoDirective],
  template: `
    <article class="card" [attr.data-testid]="TID.cards.card(student().id)" *transloco="let t">
      <header class="head">
        @if (logo(); as src) { <img class="logo" [src]="src" alt="" (error)="logo.set(null)" /> }
        <span class="center" dir="auto">{{ centerName() }}</span>
        <span class="kind">{{ t('cards.card.kind') }}</span>
      </header>
      <div class="body">
        <div class="who">
          <h2 #nameEl class="name" dir="auto">{{ name() }}</h2>
          <bdi dir="ltr" class="code">{{ student().code }}</bdi>
          @if (student().grade) { <span class="grade" dir="auto">{{ student().grade }}</span> }
        </div>
        <img class="qr" [src]="qr().src" [alt]="t('cards.card.qrAlt', { code: student().code })"
             [attr.data-testid]="TID.cards.qr(student().id)" />
      </div>
      @if (barcode(); as b) {
        <img class="barcode" [src]="b.src" [style.inline-size.mm]="b.widthMm" [alt]="t('cards.card.barcodeAlt', { code: student().code })"
             [attr.data-testid]="TID.cards.barcode(student().id)" />
      } @else {
        <span class="barcode-none"></span>
      }
    </article>
  `,
  styles: `
    :host { display: block; inline-size: 85.6mm; block-size: 54mm; }
    .card {
      box-sizing: border-box; inline-size: 85.6mm; block-size: 54mm; overflow: hidden; position: relative;
      display: grid; grid-template-rows: 8.5mm minmax(0, 1fr) 10mm; row-gap: 2mm; padding: 3mm 4mm 3.2mm;
      background: #fff; color: #000; font-family: var(--ecms-font); line-height: 1.25;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .head {
      display: flex; align-items: center; gap: 2mm; min-inline-size: 0;
      border-block-end: 0.3mm solid #000; padding-block-end: 1.2mm;
    }
    .logo { block-size: 7mm; max-inline-size: 16mm; object-fit: contain; flex: none; }
    .center {
      flex: 1 1 auto; min-inline-size: 0; font-size: 8.5pt; font-weight: 600; line-height: 1.2;
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
    }
    .kind {
      flex: none; font-size: 6.5pt; font-weight: 600; letter-spacing: 0.02em; color: #333;
      border: 0.25mm solid #333; border-radius: 1mm; padding: 0.4mm 1.4mm;
    }
    .body { display: flex; align-items: center; gap: 3mm; min-block-size: 0; }
    .who { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 1mm; }
    .name {
      margin: 0; font-size: 13pt; font-weight: 700; line-height: 1.22; overflow: hidden; overflow-wrap: anywhere;
      max-block-size: 2.44em;
    }
    .code { font-size: 11pt; font-weight: 700; letter-spacing: 0.06em; font-variant-numeric: tabular-nums; text-align: start; }
    .grade { font-size: 8pt; color: #333; }
    .qr { inline-size: 18mm; block-size: 18mm; flex: none; image-rendering: pixelated; }
    .barcode { block-size: 10mm; justify-self: center; align-self: end; image-rendering: pixelated; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentCard {
  private i18n = inject(I18nService);
  private doc = inject(DOCUMENT);
  protected readonly TID = TID;

  readonly student = input.required<StudentCardData>();
  readonly center = input.required<StudentCardsResponse['center']>();

  private readonly nameEl = viewChild<ElementRef<HTMLElement>>('nameEl');

  protected readonly name = computed(() => {
    const s = this.student();
    return this.i18n.lang() === 'en' && s.nameEn ? s.nameEn : s.nameAr;
  });
  protected readonly centerName = computed(() => {
    const c = this.center();
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  });
  /** a logo that fails to load is dropped (never a broken-image box on the card) */
  protected readonly logo = linkedSignal(() => this.center().logoUrl);
  protected readonly qr = computed(() => cardQr(this.student().code));
  /** null when the code has characters Code 128 cannot hold (an Arabic prefix): the QR still carries it */
  protected readonly barcode = computed(() => {
    try {
      const b = code128(this.student().code);
      return { src: b.src, widthMm: barcodeWidthMm(b.modules) };
    } catch {
      return null;
    }
  });

  constructor() {
    // the name: start from its length, then shrink by half points until two lines hold it (again once the fonts load)
    afterRenderEffect(() => {
      const el = this.nameEl()?.nativeElement;
      const start = nameFontPt(this.name());
      if (!el) return;
      const fit = () => {
        let pt = start;
        el.style.fontSize = `${pt}pt`;
        while (el.scrollHeight > el.clientHeight + 1 && pt > NAME_PT.min) {
          pt -= 0.5;
          el.style.fontSize = `${pt}pt`;
        }
      };
      fit();
      void this.doc.fonts?.ready.then(fit);
    });
  }
}
