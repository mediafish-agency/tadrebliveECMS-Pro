import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, type ControlValueAccessor } from '@angular/forms';
import { TuiButton, TuiError, TuiHint } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { PLAN_FEATURES_LIMITS, type L, type SaasPlanFeature } from '@ecms/shared';
import { ControlBridge } from '../../shared/forms/control-bridge';
import { bilingualValidator } from '../../shared/forms/validators';
import { EngineText } from '../../shared/i18n/engine-text';
import { BilingualInput } from './bilingual-input';
import { IconInput } from './icon-input';
import { normalizePlanFeatures, planFeatureRows, planFeaturesValidator } from './json-widget-validators';

type Row = FormGroup<{ icon: FormControl<string | null>; text: FormControl<L | null> }>;

const newRow = (f?: SaasPlanFeature): Row =>
  new FormGroup({
    icon: new FormControl<string | null>(f?.icon || 'circle-check'),
    text: new FormControl<L | null>(f?.text ?? { ar: '', en: '' }, { validators: [bilingualValidator(true, PLAN_FEATURES_LIMITS.textMax)] }),
  });

/**
 * json widget `plan-features` (registry `widget: 'plan-features'`, saas-plan.features; @ecms/shared json-widgets.ts):
 * the «المزايا» list of a SaaS plan as rows — a Lucide icon (IconInput) and the text in Arabic and English
 * (BilingualInput, ≤ 120 per language) — that can be added (≤ 12), moved up / down and removed. Value:
 * SaasPlanFeature[] (`{icon, text: {ar, en}}`, texts trimmed); null is read as no rows. Adds planFeaturesValidator
 * (the API's checkPlanFeatures + an Arabic text per row) while it lives.
 *   <ecms-plan-features-input [formControl]="c" label="المزايا" [testId]="…" />
 * Tests: `<testId>-add`, `<testId>-row-<i>` (with the icon and bilingual inputs inside), `<testId>-remove-<i>`.
 */
@Component({
  selector: 'ecms-plan-features-input',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiError, TuiHint, BilingualInput, IconInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; min-inline-size: 0; }
    .head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-2); margin-block-end: var(--ecms-space-2); }
    .caption { color: var(--ecms-text-2); font-size: 13px; }
    .count { color: var(--ecms-text-3); font: var(--ecms-font-caption); font-variant-numeric: tabular-nums; }
    ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    /* one feature = a small card: its number, the icon and the tools on top, the Arabic and English texts full width below */
    li {
      display: grid; grid-template-columns: 28px minmax(0, 260px) minmax(0, 1fr) auto; gap: var(--ecms-space-2); align-items: start;
      padding: var(--ecms-space-2) var(--ecms-space-3) var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface);
    }
    li ecms-bilingual-input { grid-column: 2 / -1; grid-row: 2; }
    .tools { grid-column: 4; justify-self: end; }
    .n { align-self: center; color: var(--ecms-text-3); font: var(--ecms-font-caption); font-variant-numeric: tabular-nums; text-align: center; }
    .tools { display: flex; gap: 2px; align-self: center; }
    .empty { margin: 0; padding: var(--ecms-space-3); border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m);
      color: var(--ecms-text-2); text-align: center; }
    .add { margin-block-start: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      li { grid-template-columns: 24px minmax(0, 1fr) auto; }
      .tools { grid-column: 3; }
    }
  `,
  template: `
    <div class="head">
      @if (label()) { <span class="caption">{{ label() }}</span> }
      <span class="count"><bdi dir="ltr">{{ rows().length }} / {{ max }}</bdi></span>
    </div>
    @if (!rows().length) {
      <p class="empty">{{ 'engine.planFeatures.empty' | transloco }}</p>
    }
    <ol>
      @for (row of rows(); track row; let i = $index; let first = $first; let last = $last) {
        <li [attr.data-testid]="testId() ? testId() + '-row-' + i : null">
          <span class="n">{{ i + 1 }}</span>
          <ecms-icon-input [formControl]="row.controls.icon" [label]="'engine.planFeatures.icon' | transloco"
                           [testId]="testId() ? testId() + '-icon-' + i : null" />
          <ecms-bilingual-input [formControl]="row.controls.text" [required]="true" [maxLen]="textMax"
                                [testId]="testId() ? testId() + '-text-' + i : null" />
          <span class="tools">
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.arrow-up" [disabled]="first || bridge.disabled()"
                    [tuiHint]="'engine.planFeatures.up' | transloco" (click)="move(i, -1)">{{ 'engine.planFeatures.up' | transloco }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.arrow-down" [disabled]="last || bridge.disabled()"
                    [tuiHint]="'engine.planFeatures.down' | transloco" (click)="move(i, 1)">{{ 'engine.planFeatures.down' | transloco }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [disabled]="bridge.disabled()"
                    [tuiHint]="'engine.planFeatures.remove' | transloco" (click)="remove(i)"
                    [attr.data-testid]="testId() ? testId() + '-remove-' + i : null">{{ 'engine.planFeatures.remove' | transloco }}</button>
          </span>
        </li>
      }
    </ol>
    <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" class="add" (click)="add()"
            [disabled]="rows().length >= max || bridge.disabled()" [attr.data-testid]="testId() ? testId() + '-add' : null">
      {{ 'engine.planFeatures.add' | transloco }}
    </button>
    <tui-error [error]="bridge.showError() ? error() : null" />
  `,
})
export class PlanFeaturesInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly testId = input<string | null>(null);

  protected readonly max = PLAN_FEATURES_LIMITS.maxItems;
  protected readonly textMax = PLAN_FEATURES_LIMITS.textMax;
  protected readonly bridge = new ControlBridge(this);
  private copy = inject(EngineText);
  private readonly list = new FormArray<Row>([]);
  /** the rows as a signal (FormArray changes are not signals; bumped on every structural change) */
  protected readonly rows = signal<Row[]>([]);
  protected readonly error = computed(() => {
    const e = this.bridge.errors();
    if (!e) return '';
    if (e['maxItems']) return this.copy.t('engine.planFeatures.tooMany', { max: this.max });
    if (e['required']) return this.copy.t('engine.planFeatures.textRequired', { n: (e['required'] as { row: number }).row + 1 });
    if (e['icon']) return this.copy.t('engine.planFeatures.iconInvalid', { n: (e['icon'] as { row: number }).row + 1 });
    if (e['maxlength']) return this.copy.t('engine.errors.maxlength', { n: this.textMax });
    return this.copy.t('errors.validation');
  });
  private onChange: (v: SaasPlanFeature[]) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    const sub = this.list.valueChanges.subscribe(() => this.emit());
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
    effect(() => (this.bridge.disabled() ? this.list.disable({ emitEvent: false }) : this.list.enable({ emitEvent: false })));
  }

  ngOnInit(): void {
    this.bridge.init([planFeaturesValidator], { detachOnDestroy: true });
  }

  protected add(): void {
    if (this.list.length >= this.max) return;
    this.list.push(newRow());
    this.sync();
    this.onTouched();
  }

  protected remove(i: number): void {
    this.list.removeAt(i);
    this.sync();
    this.onTouched();
  }

  protected move(i: number, by: -1 | 1): void {
    const j = i + by;
    if (j < 0 || j >= this.list.length) return;
    const row = this.list.at(i);
    this.list.removeAt(i, { emitEvent: false });
    this.list.insert(j, row);
    this.sync();
  }

  private sync(): void {
    this.rows.set([...this.list.controls]);
  }

  private emit(): void {
    this.onChange(normalizePlanFeatures(this.list.getRawValue()));
  }

  writeValue(v: unknown): void {
    this.list.clear({ emitEvent: false });
    for (const f of planFeatureRows(v)) this.list.push(newRow(f), { emitEvent: false });
    if (this.bridge.disabled()) this.list.disable({ emitEvent: false });
    this.sync();
  }
  registerOnChange(fn: (v: SaasPlanFeature[]) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.bridge.disabled.set(d);
  }
}
