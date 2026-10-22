import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSegmented, TuiSelect, TuiSwitch } from '@taiga-ui/kit';
import { LRN_ACCESS_KIND_LABELS, LRN_ACCESS_SCOPES, LRN_TID, type LrnAccessKind, type LrnAccessScope, type LrnCourseDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { blankDraft, fromDto, isMoneyKind, kindsFor, missing, monthChoices, monthLabel, needs, toInput, type RuleDraft } from './access-model';
import { LearningApi } from './learning-api';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/**
 * OWNER: L-W2. The course builder's «الإتاحة» (docs/PHASE9-LMS-PLAN.md §3.1, §9.1): the rules that open the course (or one
 * unit) — every student, a group, the teacher's groups of the subject and grade, a grade (± subject), and (center staff who
 * see balances) «شهر مدفوع» / «الدورة كاملة مدفوعة» — each with optional dates and an on / off switch; «عدد الطلاب المتاح
 * لهم: {{n}}» after every save. A money rule shown to a teacher is masked («قاعدة إتاحة مالية») and kept as it is.
 */
@Component({
  selector: 'ecms-learning-course-access',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInputDate, TuiLabel, TuiLoader,
    TuiSegmented, TuiSelect, TuiSwitch, TuiTextfield, M2oAutocomplete,
  ],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .count { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .count strong { font: var(--ecms-font-kpi); }
    .count .grow { flex: 1; }
    .rule { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .rule-head { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .rule-head .grow { flex: 1; font-weight: 500; }
    .masked { color: var(--ecms-text-2); }
    .switch { display: inline-flex; align-items: center; gap: var(--ecms-space-2); font: var(--ecms-font-label); }
    .err { color: var(--ecms-bad); font: var(--ecms-font-caption); margin: 0; }
  `],
  template: `
    @if (load() === 'loading') {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else {
      <div class="card count" [attr.data-testid]="TID.course.access + '-summary'">
        <span>{{ 'learning.access.matching' | transloco }}</span>
        <strong [attr.data-testid]="TID.course.matching">{{ matching() }}</strong>
        <span class="grow"></span>
        @if (dirty()) { <span class="hint" role="status">{{ 'learning.access.unsaved' | transloco }}</span> }
        <button tuiButton type="button" size="m" appearance="accent" [loading]="busy()" [disabled]="!dirty() || !valid()" (click)="save()" [attr.data-testid]="TID.course.accessSave">
          {{ 'learning.access.save' | transloco }}
        </button>
      </div>

      @for (r of drafts(); track r.id; let i = $index) {
        <section class="card rule" [attr.aria-label]="ruleTitle(r)" [attr.data-testid]="TID.course.accessRule">
          <div class="rule-head">
            <tui-icon [icon]="r.masked ? '@tui.lock' : '@tui.key-round'" />
            <span class="grow">{{ ruleTitle(r) }}</span>
            <label class="switch">
              <input tuiSwitch type="checkbox" [ngModel]="r.active" (ngModelChange)="patch(i, { active: !!$event })" [disabled]="r.masked" />
              {{ 'learning.access.active' | transloco }}
            </label>
            @if (!r.masked) {
              <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" (click)="remove(i)">{{ 'common.delete' | transloco }}</button>
            }
          </div>
          @if (r.masked) {
            <p class="masked">{{ 'learning.access.maskedHint' | transloco }}</p>
          } @else {
            <div class="form-grid">
              <tui-textfield tuiChevron [stringify]="kindLabel">
                <label tuiLabel [for]="'lrn-rule-kind-' + r.id">{{ 'learning.access.kind' | transloco }}</label>
                <input tuiSelect [id]="'lrn-rule-kind-' + r.id" [ngModel]="r.kind" (ngModelChange)="setKind(i, $event)" [attr.data-testid]="TID.course.accessKind" />
                <tui-data-list *tuiDropdown>
                  @for (k of kinds(); track k) { <button tuiOption type="button" [value]="k" [attr.data-testid]="TID.course.accessKind + '-' + k">{{ kindLabel(k) }}</button> }
                </tui-data-list>
              </tui-textfield>
              <tui-textfield tuiChevron [stringify]="unitLabel">
                <label tuiLabel [for]="'lrn-rule-unit-' + r.id">{{ 'learning.access.unit' | transloco }}</label>
                <input tuiSelect [id]="'lrn-rule-unit-' + r.id" [ngModel]="r.unitId ?? 0" (ngModelChange)="patch(i, { unitId: $event || null })" />
                <tui-data-list *tuiDropdown>
                  <button tuiOption type="button" [value]="0">{{ 'learning.access.wholeCourse' | transloco }}</button>
                  @for (u of course().units; track u.id) { <button tuiOption type="button" [value]="u.id">{{ i18n.l(u.title) }}</button> }
                </tui-data-list>
              </tui-textfield>
              @if (isMoney(r.kind)) {
                <div class="field span-2">
                  <span class="field-label" [id]="'lrn-rule-scope-' + r.id">{{ 'learning.access.scope' | transloco }}</span>
                  <tui-segmented size="s" class="lrn-seg" [attr.aria-labelledby]="'lrn-rule-scope-' + r.id" [activeItemIndex]="scopes.indexOf(r.scope ?? 'group')"
                                 (activeItemIndexChange)="patch(i, { scope: scopes[$event]! })">
                    @for (s of scopes; track s) { <button type="button">{{ 'learning.access.scopes.' + s | transloco }}</button> }
                  </tui-segmented>
                </div>
              }
              @if (shows(r, 'groupId')) {
                <ecms-m2o-autocomplete model="group" [label]="'learning.access.group' | transloco" [required]="true" [ngModel]="r.groupId" (ngModelChange)="patch(i, { groupId: $event })"
                                       [testId]="TID.course.accessGroup" />
              }
              @if (shows(r, 'teacherId')) {
                <ecms-m2o-autocomplete model="teacher" [label]="'learning.courses.teacher' | transloco" [required]="true" [ngModel]="r.teacherId" (ngModelChange)="patch(i, { teacherId: $event })" />
              }
              @if (shows(r, 'subjectId') || subjectOptional(r)) {
                <ecms-m2o-autocomplete model="subject" [label]="'learning.course.subject' | transloco" [required]="shows(r, 'subjectId')" [ngModel]="r.subjectId"
                                       (ngModelChange)="patch(i, { subjectId: $event })" />
              }
              @if (shows(r, 'gradeId')) {
                <ecms-m2o-autocomplete model="grade" [label]="'learning.course.grade' | transloco" [required]="true" [ngModel]="r.gradeId" (ngModelChange)="patch(i, { gradeId: $event })"
                                       [testId]="TID.course.accessGrade" />
              }
              @if (r.kind === 'paid_month') {
                <tui-textfield tuiChevron [stringify]="monthText">
                  <label tuiLabel [for]="'lrn-rule-month-' + r.id">{{ 'learning.access.month' | transloco }}</label>
                  <input tuiSelect [id]="'lrn-rule-month-' + r.id" [ngModel]="r.periodMonth" (ngModelChange)="patch(i, { periodMonth: $event })" />
                  <tui-data-list *tuiDropdown>
                    @for (m of months; track m) { <button tuiOption type="button" [value]="m">{{ monthText(m) }}</button> }
                  </tui-data-list>
                </tui-textfield>
              }
              <tui-textfield [tuiTextfieldCleaner]="true">
                <label tuiLabel [for]="'lrn-rule-from-' + r.id">{{ 'learning.access.startsOn' | transloco }}</label>
                <input tuiInputDate [id]="'lrn-rule-from-' + r.id" [ngModel]="r.startsOn" (ngModelChange)="patch(i, { startsOn: $event })" />
                <tui-calendar *tuiDropdown />
              </tui-textfield>
              <tui-textfield [tuiTextfieldCleaner]="true">
                <label tuiLabel [for]="'lrn-rule-to-' + r.id">{{ 'learning.access.endsOn' | transloco }}</label>
                <input tuiInputDate [id]="'lrn-rule-to-' + r.id" [ngModel]="r.endsOn" (ngModelChange)="patch(i, { endsOn: $event })" />
                <tui-calendar *tuiDropdown />
              </tui-textfield>
            </div>
            @if (problems(r).length) { <p class="err" role="status">{{ 'learning.access.incomplete' | transloco }}</p> }
          }
        </section>
      } @empty {
        <div class="card"><p class="hint">{{ 'learning.access.empty' | transloco }}</p></div>
      }
      <div>
        <button tuiButton type="button" size="m" appearance="secondary" iconStart="@tui.plus" (click)="add()" [attr.data-testid]="TID.course.accessAdd">{{ 'learning.access.add' | transloco }}</button>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CourseAccess {
  readonly course = input.required<LrnCourseDto>();
  /** canSeeBalances + learning:manage */
  readonly money = input(false);

  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  protected readonly scopes = LRN_ACCESS_SCOPES;
  protected readonly months = monthChoices();
  protected readonly load = signal<'loading' | 'ready'>('loading');
  protected readonly drafts = signal<RuleDraft[]>([]);
  private readonly saved = signal('[]');
  protected readonly matching = signal(0);
  protected readonly busy = signal(false);
  private nextLocal = -1;

  protected readonly kinds = computed(() => kindsFor(this.money()));
  protected readonly dirty = computed(() => JSON.stringify(this.drafts().map(toInput)) !== this.saved());
  protected readonly valid = computed(() => this.drafts().every((d) => !missing(d).length));

  constructor() {
    effect(() => {
      const id = this.course().id;
      untracked(() => void this.fetch(id));
    });
  }

  hasChanges(): boolean {
    return this.dirty();
  }

  private async fetch(courseId: number): Promise<void> {
    try {
      const r = await this.api.access(courseId);
      this.apply(r.rules.map(fromDto), r.matching);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.load.set('ready');
    }
  }

  private apply(drafts: RuleDraft[], matching: number): void {
    this.drafts.set(drafts);
    this.saved.set(JSON.stringify(drafts.map(toInput)));
    this.matching.set(matching);
  }

  protected readonly kindLabel = (k: LrnAccessKind): string => this.i18n.l(LRN_ACCESS_KIND_LABELS[k]);
  protected readonly unitLabel = (id: number): string => (id ? this.i18n.l(this.course().units.find((u) => u.id === id)?.title) : this.i18n.t('learning.access.wholeCourse'));
  protected readonly monthText = (m: string | null): string => (m ? monthLabel(m, this.i18n.locale()) : '');
  protected isMoney = isMoneyKind;
  protected problems = missing;

  protected shows(r: RuleDraft, key: 'groupId' | 'teacherId' | 'subjectId' | 'gradeId'): boolean {
    return needs(r.kind, r.scope).includes(key);
  }

  /** a grade rule may narrow to a subject */
  protected subjectOptional(r: RuleDraft): boolean {
    return r.kind === 'grade' || (isMoneyKind(r.kind) && r.scope === 'grade');
  }

  protected ruleTitle(r: RuleDraft): string {
    if (r.masked) return this.i18n.l(LRN_ACCESS_KIND_LABELS.money);
    const unit = r.unitId ? ` — ${this.unitLabel(r.unitId)}` : '';
    return `${this.kindLabel(r.kind)}${unit}`;
  }

  protected patch(i: number, p: Partial<RuleDraft>): void {
    this.drafts.update((list) => list.map((d, j) => (j === i ? { ...d, ...p } : d)));
  }

  protected setKind(i: number, kind: LrnAccessKind): void {
    this.patch(i, { kind, scope: isMoneyKind(kind) ? (this.drafts()[i]?.scope ?? 'group') : null, periodMonth: kind === 'paid_month' ? (this.drafts()[i]?.periodMonth ?? this.months[6]!) : null });
  }

  protected add(): void {
    this.drafts.update((list) => [...list, blankDraft(this.nextLocal--)]);
  }

  protected remove(i: number): void {
    this.drafts.update((list) => list.filter((_, j) => j !== i));
  }

  async save(): Promise<boolean> {
    if (!this.valid() || this.busy()) return false;
    this.busy.set(true);
    try {
      const r = await this.api.saveAccess(this.course().id, { rules: this.drafts().map((d) => (d.masked ? { ...toInput(d), masked: true } as never : toInput(d))) });
      this.apply(r.rules.map(fromDto), r.matching);
      this.toast.success(this.i18n.t('learning.access.saved', { n: r.matching }));
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
