import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, computed, effect, inject, input, signal } from '@angular/core';
import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiSegmented, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { API, POS_LIMITS, TID, type StudentCardsResponse } from '@ecms/shared';
import { PageTitle } from '../../../core/layout/page-title.service';
import { TourService } from '../../../core/tour/tour.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../../shared/ui/empty-state';
import { printWhenReady } from '../../payments/receipt-print';
import { CARDS_LAYOUTS, cropMarks, isCardsLayout, paginate, parseIds, type CardsLayout } from './card-layout';
import { removeCardsPageStyle, syncCardsPageStyle } from './cards-print';
import { StudentCard } from './student-card';

type Selection = { ids: number[] } | { groupId: number };
type LoadError = 'notFound' | 'forbidden' | 'failed';

const LAYOUT_KEY = 'ecms.cards.layout';

function savedLayout(): CardsLayout | null {
  try {
    const v = localStorage.getItem(LAYOUT_KEY);
    return isCardsLayout(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * /print/cards?ids=1,2,3 | ?groupId= (staff, no shell): the student cards «بطاقة الطالب» of the students or of a group's
 * members, on an A4 sheet of 10 with crop marks or one card per page for a PVC card printer. Never prints by itself:
 * cards are printed from a normal browser profile (the reception screen's kiosk-printing shortcut would send them to the
 * receipt printer without a dialog).
 */
@Component({
  selector: 'ecms-cards-page',
  imports: [RouterLink, TuiButton, TuiIcon, TuiSegmented, TuiSkeleton, TranslocoDirective, EmptyState, StudentCard, ...I18N_PIPES],
  providers: [provideTranslocoScope('cards')],
  template: `
    <ng-container *transloco="let t">
      <nav class="toolbar no-print" [attr.aria-label]="t('cards.toolbar')" [attr.data-testid]="TID.cards.page">
        <a tuiButton appearance="flat" size="m" iconStart="@tui.arrow-left" class="rtl-flip-icon back" [routerLink]="backLink()">
          {{ t('cards.back') }}
        </a>
        <div class="title">
          <h1>{{ t('cards.title') }}</h1>
          @if (data(); as d) {
            <p class="sub">
              @if (d.group) { <span>{{ t('cards.group', { name: d.group.name }) }}</span><span aria-hidden="true"> · </span> }
              <span>{{ t('cards.count', { n: (d.students.length | num) }) }}</span>
            </p>
          }
        </div>
        <div class="controls">
          <tui-segmented size="m" class="layouts" [activeItemIndex]="layoutIndex()" (activeItemIndexChange)="setLayout(layouts[$event]!)"
                         [attr.data-testid]="TID.cards.layouts">
            @for (l of layouts; track l) {
              <button type="button" [attr.data-testid]="TID.cards.layout(l)" [attr.aria-pressed]="layout() === l">
                <tui-icon [icon]="l === 'a4' ? '@tui.layout-grid' : '@tui.credit-card'" class="seg-icon" />{{ t('cards.layout.' + l) }}
              </button>
            }
          </tui-segmented>
          <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" (click)="print()" [disabled]="!pages().length"
                  [attr.data-testid]="TID.cards.print">
            {{ t('cards.print') }}
          </button>
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.languages" (click)="i18n.toggle()">
            {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
          </button>
        </div>
        <ul class="hints" [attr.data-testid]="TID.cards.hints">
          <li><tui-icon icon="@tui.info" aria-hidden="true" />{{ t('cards.hint.profile') }}</li>
          <li><tui-icon icon="@tui.printer" aria-hidden="true" />{{ t('cards.hint.' + layout()) }}</li>
        </ul>
      </nav>

      @if (error(); as e) {
        <div class="state" tuiTheme="light">
          <ecms-empty-state icon="id-card" [title]="t('cards.error.' + e)" [message]="t('cards.error.' + e + 'Hint')">
            @if (e === 'failed') {
              <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="res.reload()">
                {{ t('cards.retry') }}
              </button>
            }
          </ecms-empty-state>
        </div>
      } @else if (data(); as d) {
        @if (!d.students.length) {
          <div class="state" tuiTheme="light" [attr.data-testid]="TID.cards.empty">
            <ecms-empty-state icon="id-card" [title]="t('cards.empty')" [message]="t(d.group ? 'cards.emptyGroupHint' : 'cards.emptyHint')" />
          </div>
        } @else {
          <div class="stage" [class.a4]="layout() === 'a4'" [class.cr80]="layout() === 'cr80'">
            @for (page of pages(); track $index) {
              @if (layout() === 'a4') {
                <section class="sheet" [attr.aria-label]="t('cards.sheet', { n: $index + 1 })">
                  @for (m of marksFor(page.length); track $index) {
                    <i class="crop" [style.left.mm]="m.x" [style.top.mm]="m.y" [style.width.mm]="m.w" [style.height.mm]="m.h"></i>
                  }
                  <div class="grid">
                    @for (s of page; track s.id) { <ecms-student-card [student]="s" [center]="d.center" [attr.data-testid]="TID.cards.one" /> }
                  </div>
                </section>
              } @else {
                <section class="single">
                  <ecms-student-card [student]="page[0]!" [center]="d.center" [attr.data-testid]="TID.cards.one" />
                </section>
              }
            }
          </div>
        }
      } @else if (selection()) {
        <div class="state skeleton" tuiTheme="light" aria-busy="true">
          <span class="sk" [tuiSkeleton]="true">—</span>
          <span class="sk" [tuiSkeleton]="true">—</span>
        </div>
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
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
      box-shadow: var(--ecms-elevation-1);
    }
    .back { justify-self: start; }
    .title { min-inline-size: 0; }
    h1 { margin: 0; font: var(--ecms-font-heading); }
    .sub { margin: 2px 0 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--ecms-space-2); }
    .seg-icon { font-size: 18px; margin-inline-end: 6px; }
    .hints {
      grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: var(--ecms-space-1) var(--ecms-space-5); margin: 0; padding: 0;
      list-style: none; font: var(--ecms-font-caption); color: var(--ecms-text-2);
      li { display: inline-flex; align-items: center; gap: 6px; }
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; }
    }

    .state {
      inline-size: 100%; max-inline-size: 560px; margin-inline: auto; padding: var(--ecms-space-4);
      background: var(--ecms-surface); color: var(--ecms-ink-strong);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-2);
    }
    .skeleton { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .sk { display: block; block-size: 54mm; max-block-size: 160px; border-radius: var(--ecms-radius-m); }

    .stage { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-5); overflow-x: auto; padding-block-end: 2px; }
    .stage.cr80 { flex-direction: row; flex-wrap: wrap; justify-content: center; }
    /* the A4 sheet: 2 × 5 cards edge to edge, centred; the crop marks sit in the margins */
    .sheet {
      position: relative; flex: none; box-sizing: border-box; inline-size: 210mm; block-size: 296.8mm; overflow: hidden;
      background: #fff; box-shadow: var(--ecms-elevation-2); direction: ltr;
    }
    .grid {
      position: absolute; inset-block-start: 13.5mm; inset-inline-start: 19.4mm;
      display: grid; grid-template-columns: repeat(2, 85.6mm); grid-auto-rows: 54mm; direction: var(--cards-dir, rtl);
    }
    .crop { position: absolute; display: block; background: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    /* on screen only: the card outline (paper cutters follow the crop marks) */
    .sheet ecms-student-card { outline: 1px dashed #d4d4d8; outline-offset: -0.5px; }
    .single { flex: none; inline-size: 85.6mm; block-size: 54mm; overflow: hidden; background: #fff; box-shadow: var(--ecms-elevation-2); border-radius: 3mm; }

    @media print {
      :host { background: none; padding: 0; min-block-size: 0; }
      .no-print { display: none !important; }
      .stage { display: block; overflow: visible; padding: 0; gap: 0; }
      .sheet, .single { box-shadow: none; border-radius: 0; margin: 0; }
      .sheet + .sheet, .single + .single { break-before: page; }
      .sheet ecms-student-card { outline: none; }
      .single { block-size: 53.9mm; }
    }
    @media (max-width: 719.98px) {
      :host { padding-inline: var(--ecms-space-2); }
      .toolbar { grid-template-columns: minmax(0, 1fr); padding: var(--ecms-space-3); }
      .controls { justify-content: flex-start; }
      /* the two layout choices share the row; the A4 sheet scrolls sideways inside the stage */
      .layouts { inline-size: 100%; }
      .seg-icon { display: none; }
      .stage { align-items: flex-start; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.--cards-dir]': 'i18n.dir()' },
})
export class CardsPage {
  private http = inject(HttpClient);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly layouts = CARDS_LAYOUTS;

  /** query params */
  readonly ids = input<string>();
  readonly groupId = input<string>();
  /** ?layout=a4|cr80 (else the last one used on this browser, else A4) */
  readonly layoutParam = input<string | undefined>(undefined, { alias: 'layout' });

  private readonly chosen = signal<CardsLayout | null>(null);
  readonly layout = computed<CardsLayout>(() => {
    const p = this.layoutParam();
    return this.chosen() ?? (isCardsLayout(p) ? p : (savedLayout() ?? 'a4'));
  });
  protected readonly layoutIndex = computed(() => CARDS_LAYOUTS.indexOf(this.layout()));

  readonly selection = computed<Selection | null>(() => {
    const g = Number(this.groupId());
    if (Number.isInteger(g) && g > 0) return { groupId: g };
    const ids = parseIds(this.ids(), POS_LIMITS.cardsMax);
    return ids.length ? { ids } : null;
  });

  readonly res = rxResource({
    params: () => this.selection() ?? undefined,
    stream: ({ params }) =>
      this.http.get<StudentCardsResponse>(API.cards, {
        params: 'groupId' in params ? { groupId: String(params.groupId) } : { ids: params.ids.join(',') },
      }),
  });
  readonly data = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly error = computed<LoadError | null>(() => {
    if (!this.selection()) return 'notFound';
    const e = this.res.error() as HttpErrorResponse | undefined;
    if (!e) return null;
    // 404 group_not_found (or another teacher's group), 422 cards_selection_invalid
    return e.status === 404 || e.status === 422 || e.status === 400 ? 'notFound' : e.status === 403 ? 'forbidden' : 'failed';
  });
  readonly pages = computed(() => paginate(this.data()?.students ?? [], this.layout()));
  protected readonly backLink = computed(() => {
    const s = this.selection();
    if (!s) return '/m/student';
    if ('groupId' in s) return `/m/group/${s.groupId}`;
    return s.ids.length === 1 ? `/m/student/${s.ids[0]}` : '/m/student';
  });

  constructor() {
    inject(PageTitle).setKey('cards.title');
    // «الجولة الإرشادية»: this page is outside the shell (a new tab from the student and group pages), so nothing else
    // has created TourService yet; injecting it here lets its first navigation start the cards tour (tour-pages.ts) —
    // the service is tiny, the engine chunk loads only when a tour starts
    inject(TourService);
    effect(() => syncCardsPageStyle(this.doc, this.layout()));
    inject(DestroyRef).onDestroy(() => removeCardsPageStyle(this.doc));
  }

  protected marksFor(count: number) {
    return cropMarks(count, this.i18n.isRtl());
  }

  setLayout(l: CardsLayout) {
    this.chosen.set(l);
    try {
      localStorage.setItem(LAYOUT_KEY, l);
    } catch {
      /* private window: the choice lasts for this page only */
    }
  }

  /**
   * The print dialog, once the fonts and every QR / barcode / logo image are ready. Never automatic. Also ticks the
   * `cards` step of the owner's checklist «ابدأ مركزك خطوة بخطوة» (only the first time counts; a failure is ignored).
   */
  print() {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('.stage'));
    if (this.data()?.students.length) void firstValueFrom(this.http.post(API.onboarding.cardsPrinted, {})).catch(() => undefined);
  }
}
