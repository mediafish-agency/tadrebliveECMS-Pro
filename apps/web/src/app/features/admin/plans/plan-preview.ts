import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import type { L, Lang, SaasPeriod } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { FormStore } from '../../../engine/form/form-store';
import { planFeatureRows } from '../../../engine/form/json-widget-validators';
import { ADMIN_TID } from '../admin-tid';
import { ltrIsolate, trialLine, yearNote } from './plan-pricing';
import { PlanPricesStore } from './plan-prices.store';

/** The /pricing card's fixed texts (docs/design/copy/pricing.md «Plan card»): the preview shows either language. */
const CARD: Record<string, L> = {
  month: { ar: 'شهري', en: 'Monthly' },
  year: { ar: 'سنوي', en: 'Yearly' },
  perMonth: { ar: 'شهريًا', en: 'a month' },
  perYear: { ar: 'سنويًا', en: 'a year' },
  noteMonth: { ar: 'يُجدَّد كل شهر، ويمكنك التحويل إلى السنوي عند التجديد.', en: 'Renews every month; switch to yearly at renewal.' },
  vat: { ar: 'الأسعار شاملة ضريبة القيمة المضافة \u206614%\u2069', en: 'Prices include 14% VAT' },
  contact: { ar: 'تواصل معنا', en: 'Contact us' },
  contactNote: { ar: 'يحدد فريق المبيعات السعر معك حسب مدة اشتراك المركز.', en: 'Our sales team sets the price with you based on the billing period.' },
  ctaPrimary: { ar: 'ابدأ تجربتك المجانية', en: 'Start your free trial' },
  ctaSecondary: { ar: 'احجز عرضًا توضيحيًا', en: 'Book a demo' },
  includes: { ar: 'تشمل الباقة', en: 'The plan includes' },
};

const pick = (l: L | null | undefined, lang: Lang): string => (l ? (lang === 'en' ? l.en || '' : l.ar || '') : '');
const isL = (v: unknown): v is L => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Live preview of the /pricing plan card (docs/DESIGN.md §9.8) while the plan is edited: the form's unsaved name,
 * tagline, trial days, highlight and features (FormStore values) with the plan's live prices (PlanPricesStore), in
 * Arabic or English and monthly or yearly. Prices are VAT-included EGP, read left to right; the yearly saving is
 * computed from the two prices (saasYearlySavingPct), never typed. Placed inside <ecms-form-shell> (FormStore scope).
 */
@Component({
  selector: 'ecms-plan-preview',
  imports: [TranslocoPipe, TuiIcon, TuiSegmented],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <h2 class="ttl">{{ 'platform.plans.preview' | transloco }}</h2>
      <tui-segmented size="s" class="lang" [activeItemIndex]="lang() === 'ar' ? 0 : 1" (activeItemIndexChange)="lang.set($event === 0 ? 'ar' : 'en')">
        <button type="button" lang="ar">العربية</button>
        <button type="button" lang="en">English</button>
      </tui-segmented>
    </div>
    <article class="plan" [class.highlight]="highlight()" [attr.dir]="lang() === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="lang()" [attr.data-testid]="TID.planPreview">
      @if (!isPublic()) { <span class="hidden-tag"><tui-icon icon="@tui.eye-off" />{{ 'platform.plans.notPublic' | transloco }}</span> }
      <h3 class="name">{{ name() || '—' }}</h3>
      @if (tagline()) { <p class="tagline">{{ tagline() }}</p> }

      @if (hasPrices()) {
        <div class="toggle" role="radiogroup" [attr.aria-label]="t('month') + ' / ' + t('year')">
          @for (p of periods; track p) {
            <button type="button" role="radio" [class.on]="period() === p" [attr.aria-checked]="period() === p" (click)="period.set(p)"
                    [disabled]="!priceOf(p)" [attr.data-testid]="TID.previewPeriod(p)">
              {{ t(p) }}@if (p === 'year' && card().savingPct) { <span class="save">{{ savingText() }}</span> }
            </button>
          }
        </div>
        @if (priceOf(period()); as amount) {
          <div class="price"><bdi dir="ltr" class="amount">{{ fmt(amount) }}<small>{{ lang() === 'ar' ? 'ج.م' : 'EGP' }}</small></bdi>
            <span class="per">{{ t(period() === 'month' ? 'perMonth' : 'perYear') }}</span></div>
          <p class="note">{{ period() === 'month' ? t('noteMonth') : yearNoteText() }}</p>
        }
        <p class="vat"><tui-icon icon="@tui.receipt-text" />{{ t('vat') }}</p>
      } @else {
        <div class="contact">{{ t('contact') }}</div>
        <p class="note">{{ t('contactNote') }}</p>
      }

      <div class="ctas">
        <span class="btn primary">{{ t('ctaPrimary') }}</span>
        <span class="btn secondary">{{ t('ctaSecondary') }}</span>
      </div>
      @if (trialDays() > 0) { <p class="trial"><tui-icon icon="@tui.circle-check" />{{ trialText() }}</p> }

      @if (features().length) {
        <div class="divider"></div>
        <p class="includes">{{ t('includes') }}</p>
        <ul class="checks">
          @for (f of features(); track $index) {
            <li><tui-icon [icon]="'@tui.' + (f.icon || 'circle-check')" /><span>{{ pickText(f.text) || '—' }}</span></li>
          }
        </ul>
      }
    </article>
  `,
  styles: `
    :host { display: block; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); margin-block-end: var(--ecms-space-3); }
    .ttl { margin: 0; font: var(--ecms-font-heading); }
    .plan {
      position: relative; display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-5);
      border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-l); background: var(--ecms-surface); color: var(--ecms-text);
      font-family: inherit; text-align: start;
    }
    .plan.highlight { border-color: var(--ecms-signal); box-shadow: inset 0 0 0 1px var(--ecms-signal); }
    .hidden-tag {
      align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: var(--ecms-radius-pill);
      background: var(--ecms-surface-2); color: var(--ecms-text-2); font: var(--ecms-font-caption);
    }
    .hidden-tag tui-icon { font-size: 14px; }
    .name { margin: 0; font: var(--ecms-font-title); }
    .tagline { margin: 0; color: var(--ecms-text-2); }
    .toggle { display: inline-flex; align-self: flex-start; padding: 3px; gap: 2px; border-radius: var(--ecms-radius-pill); background: var(--ecms-surface-2); }
    .toggle button {
      display: inline-flex; align-items: center; gap: 6px; min-block-size: 32px; padding-inline: 14px; border: 0; border-radius: var(--ecms-radius-pill);
      background: transparent; color: var(--ecms-text-2); font: inherit; font-weight: 500; cursor: pointer;
    }
    .toggle button.on { background: var(--ecms-surface); color: var(--ecms-text); box-shadow: var(--ecms-elevation-1); }
    .toggle button:disabled { opacity: 0.5; cursor: default; }
    .save { padding: 0 6px; border-radius: var(--ecms-radius-pill); background: var(--ecms-signal-soft); color: var(--ecms-signal-ink); font-size: 12px; }
    .price { display: flex; align-items: baseline; gap: var(--ecms-space-2); flex-wrap: wrap; }
    .amount { font-size: 34px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .amount small { margin-inline-start: 4px; font-size: 15px; font-weight: 600; color: var(--ecms-text-2); }
    .per { color: var(--ecms-text-2); }
    .contact { font-size: 28px; font-weight: 700; }
    .note { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .vat { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .vat tui-icon, .trial tui-icon { font-size: 16px; }
    .ctas { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .btn { display: grid; place-items: center; min-block-size: 44px; border-radius: var(--ecms-radius-m); font-weight: 600; }
    .btn.primary { background: var(--ecms-signal); color: var(--ecms-on-signal); }
    .btn.secondary { box-shadow: inset 0 0 0 1px var(--ecms-border-strong); color: var(--ecms-text); }
    .trial { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-ok); font-size: 13px; font-weight: 500; }
    .divider { block-size: 1px; background: var(--ecms-border); }
    .includes { margin: 0; font-weight: 600; }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .checks li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .checks tui-icon { flex: none; margin-block-start: 2px; font-size: 18px; color: var(--ecms-ok); }
  `,
})
export class PlanPreview {
  protected readonly TID = ADMIN_TID;
  private store = inject(FormStore);
  private prices = inject(PlanPricesStore);
  protected readonly periods: readonly SaasPeriod[] = ['month', 'year'];
  /** the card's language: the reader's at first (the public site has both), switched with the toggle */
  protected readonly lang = signal<Lang>(inject(I18nService).lang());
  protected readonly period = signal<SaasPeriod>('month');

  private readonly v = this.store.values;
  protected readonly card = this.prices.card;
  protected readonly name = computed(() => pick(isL(this.v()['name']) ? (this.v()['name'] as L) : null, this.lang()));
  protected readonly tagline = computed(() => pick(isL(this.v()['tagline']) ? (this.v()['tagline'] as L) : null, this.lang()));
  protected readonly highlight = computed(() => this.v()['highlight'] === true);
  protected readonly isPublic = computed(() => this.v()['isPublic'] === true);
  protected readonly trialDays = computed(() => Number(this.v()['trialDays'] ?? 0) || 0);
  protected readonly features = computed(() => planFeatureRows(this.v()['features']));
  protected readonly hasPrices = computed(() => this.card().month !== null || this.card().year !== null);
  protected readonly trialText = computed(() => trialLine(this.trialDays(), this.lang()));
  protected readonly savingText = computed(() => (this.lang() === 'ar' ? `التوفير: ${ltrIsolate(`${this.card().savingPct}%`)}` : `Save ${this.card().savingPct}%`));
  protected readonly yearNoteText = computed(() => {
    const c = this.card();
    return c.yearPerMonth === null ? '' : yearNote(this.fmt(c.yearPerMonth), c.savingPct, this.lang());
  });

  constructor() {
    // the shown period always has a price when the plan has one (a yearly-only plan opens on «سنوي»)
    effect(() => {
      const c = this.card();
      untracked(() => {
        const other: SaasPeriod = this.period() === 'month' ? 'year' : 'month';
        if (this.priceOf(this.period()) === null && (other === 'month' ? c.month : c.year) !== null) this.period.set(other);
      });
    });
  }

  protected t(key: string): string {
    return pick(CARD[key], this.lang());
  }

  protected pickText(l: L): string {
    return pick(l, this.lang());
  }

  protected priceOf(p: SaasPeriod): number | null {
    return p === 'month' ? this.card().month : this.card().year;
  }

  /** «1,140» — the public site's Latin digits with thousands separators, whole pounds unless there are piasters */
  protected fmt(n: number): string {
    const frac = Math.round(n * 100) % 100 !== 0;
    return new Intl.NumberFormat('en-US', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 }).format(n);
  }
}
