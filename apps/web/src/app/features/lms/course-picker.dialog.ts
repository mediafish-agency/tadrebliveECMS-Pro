import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCell, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiRadio, TuiTextfield, TuiTitle } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiChip, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { TID, type LmsCatalogCourse, type LmsCatalogResponse, type LmsMappingKey, type LmsMappingsUpdateResult } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { LmsApi } from './lms-api';
import {
  PICKER_SCOPES, activeAffected, chipText, choiceComplete, expandSelection, filterCatalog, findCell, scopeCells, updateSize,
  type MappingGrid, type PickerAction, type PickerScope,
} from './lms-grid';

export interface CoursePickerData {
  grid: MappingGrid;
  cell: LmsMappingKey;
  /** «الثالث الثانوي», «الكيمياء» (null = the whole grade), «أكتوبر 2026» */
  gradeName: string;
  subjectName: string | null;
  monthLabel: string;
  /** 'environment:instanceId' of the mappings (the catalog's cache key) */
  catalogScope: string;
}

/** Opens the picker for a cell; resolves to the PUT result when something was saved. */
export function openCoursePicker(dialogs: EcmsDialogs, label: string, data: CoursePickerData): Promise<LmsMappingsUpdateResult | null> {
  return dialogs.open<LmsMappingsUpdateResult, CoursePickerData>(CoursePickerDialog, { data, label, size: 'm' });
}

/** Catalog dates (ISO UTC) as dd/mm/yyyy in Cairo, for the search text. */
const searchDate = (iso: string): string => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
};

/**
 * «اختيار دورة» for one cell of «ربط الدورات بالصفوف»: search the instance's catalog (name, short name, category,
 * dates), pick a course and — when it has groups — one of its LMS groups, or «بدون دورة»; apply to this month, this and
 * the remaining months, or every grade this month. Warns when cells that change already have subscriptions on the LMS
 * (they are not moved). Saves through PUT API.lms.mappings itself and closes with its result.
 */
@Component({
  selector: 'ecms-course-picker-dialog',
  imports: [
    FormsModule, TranslocoDirective, TuiBadge, TuiButton, TuiButtonLoading, TuiCell, TuiChip, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiRadio,
    TuiSkeleton, TuiTextfield, TuiTitle, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('lms')],
  template: `
    <div class="picker" *transloco="let t" [attr.data-testid]="TID.lms.picker.dialog">
      <p class="where">
        <bdi>{{ data.gradeName }}</bdi>
        @if (data.subjectName) { <span class="sep" aria-hidden="true">·</span><bdi>{{ data.subjectName }}</bdi> }
        <span class="sep" aria-hidden="true">·</span><span>{{ data.monthLabel }}</span>
      </p>
      @if (current(); as c) {
        <p class="current">
          <span class="current-label">{{ t('lms.picker.current') }}</span>
          @if (c.courseId === null) { <span tuiChip size="xs" appearance="neutral">{{ t('lms.cell.none') }}</span> }
          @else { <span tuiChip size="xs" appearance="neutral"><bdi>{{ currentText()!.course }}</bdi>@if (currentText()!.group) { <span class="g">· <bdi>{{ currentText()!.group }}</bdi></span> }</span> }
        </p>
      }

      <div class="search-row">
        <tui-textfield class="search" iconStart="@tui.search" [tuiTextfieldCleaner]="true">
          <label tuiLabel for="lms-picker-search">{{ t('lms.picker.search') }}</label>
          <input tuiInput id="lms-picker-search" autocomplete="off" [ngModel]="query()" (ngModelChange)="query.set($event)"
                 [attr.data-testid]="TID.lms.picker.search" />
        </tui-textfield>
        <button tuiIconButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="refreshing()" (click)="loadCatalog(true)"
                [tuiHint]="t('lms.picker.refresh')" [attr.data-testid]="TID.lms.mapping.refreshCatalog">{{ t('lms.picker.refresh') }}</button>
      </div>

      <div class="list" role="radiogroup" [attr.aria-label]="t('lms.picker.courses')" [attr.aria-busy]="loading()">
        <button tuiCell type="button" role="radio" class="row none" [class.on]="noCourse()" [attr.aria-checked]="noCourse()" (click)="pickNone()"
                [attr.data-testid]="TID.lms.picker.noCourse">
          <span class="mark" aria-hidden="true"><tui-icon icon="@tui.ban" /></span>
          <span tuiTitle>{{ t('lms.cell.none') }}<span tuiSubtitle>{{ t('lms.picker.noneHint') }}</span></span>
          @if (noCourse()) { <tui-icon icon="@tui.check" class="tick" /> }
        </button>

        @if (loading() && !catalog()) {
          @for (i of [1, 2, 3, 4]; track i) {
            <div class="row skel"><span [tuiSkeleton]="true" class="sk-title">— — — — — — — —</span><span [tuiSkeleton]="true" class="sk-sub">— — — —</span></div>
          }
        } @else if (catalogError()) {
          <div class="notice bad" role="alert">
            <tui-icon icon="@tui.cloud-off" />
            <span class="grow">{{ catalogError() }}</span>
            <button tuiButton type="button" appearance="secondary" size="xs" (click)="loadCatalog(false)">{{ t('lms.common.retry') }}</button>
          </div>
        } @else {
          @for (c of shown(); track c.id) {
            <button tuiCell type="button" role="radio" class="row" [class.on]="c.id === courseId()" [attr.aria-checked]="c.id === courseId()"
                    (click)="pickCourse(c)" [attr.data-testid]="TID.lms.picker.course(c.id)">
              <span class="mark" aria-hidden="true"><tui-icon icon="@tui.book-marked" /></span>
              <span tuiTitle>
                <bdi class="name">{{ c.displayName || c.name }}</bdi>
                <span tuiSubtitle class="meta">
                  @if (c.shortName) { <bdi dir="auto" class="short">{{ c.shortName }}</bdi> }
                  @if (c.categoryName) { <bdi>{{ c.categoryName }}</bdi> }
                  @if (c.startDate || c.endDate) {
                    <span class="dates"><bdi dir="ltr">{{ c.startDate | appDate }}@if (c.endDate) { – {{ c.endDate | appDate }} }</bdi></span>
                  }
                  @if (c.groups.length) { <span>{{ t('lms.picker.groups', { count: (c.groups.length | num) }) }}</span> }
                </span>
              </span>
              @if (c.id === courseId()) { <tui-icon icon="@tui.check" class="tick" /> }
            </button>
            @if (c.id === courseId() && c.groups.length) {
              <div class="groups" role="radiogroup" [attr.aria-label]="t('lms.picker.group')">
                <span class="groups-label">{{ t('lms.picker.group') }} <span class="req">*</span></span>
                @for (g of c.groups; track g.id) {
                  <button tuiChip type="button" size="s" role="radio" [attr.aria-checked]="g.id === groupId()" [appearance]="g.id === groupId() ? 'primary' : 'neutral'"
                          (click)="groupId.set(g.id)" [attr.data-testid]="TID.lms.picker.group(g.id)"><bdi>{{ g.name }}</bdi></button>
                }
                @if (!groupId()) { <small class="need">{{ t('lms.picker.groupRequired') }}</small> }
              </div>
            }
          } @empty {
            @if (catalog()) {
              <p class="empty">{{ query() ? t('lms.picker.noMatch') : t('lms.picker.emptyCatalog') }}</p>
            }
          }
          @if (catalog()?.truncated) { <p class="truncated"><tui-icon icon="@tui.info" />{{ t('lms.picker.truncated') }}</p> }
        }
      </div>

      <fieldset class="scopes">
        <legend>{{ t('lms.picker.scope') }}</legend>
        @for (s of scopes; track s) {
          <label tuiLabel class="scope">
            <input tuiRadio type="radio" name="lms-picker-scope" [value]="s" [ngModel]="scope()" (ngModelChange)="scope.set($event)"
                   [attr.data-testid]="TID.lms.picker.scope(s)" />
            <span>{{ t(scopeKey(s)) }}
              @if (scopeCount(s) > 1) { <span tuiBadge size="s" appearance="neutral" class="count">{{ scopeCount(s) | num }}</span> }
            </span>
          </label>
        }
      </fieldset>

      @if (affected() > 0) {
        <div class="notice warn" role="status" [attr.data-testid]="TID.lms.picker.activeWarning">
          <tui-icon icon="@tui.triangle-alert" />
          <span><strong>{{ t('lms.picker.activeWarning') }}</strong> {{ t('lms.picker.activeWarningHint', { count: (affected() | num) }) }}</span>
        </div>
      }

      <footer class="actions">
        @if (current()) {
          <button tuiButton type="button" appearance="flat" size="m" iconStart="@tui.unlink" class="clear" [disabled]="busy()" (click)="clear()"
                  [attr.data-testid]="TID.lms.picker.clear">{{ t('lms.picker.clear') }}</button>
        }
        <span class="spacer"></span>
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()" [attr.data-testid]="TID.lms.picker.cancel">{{ t('lms.common.cancel') }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [loading]="busy()" [disabled]="!canSave()" (click)="confirm()"
                [attr.data-testid]="TID.lms.picker.confirm">{{ t('lms.common.save') }}</button>
      </footer>
    </div>
  `,
  styles: `
    .picker { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    .where { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-label); font-weight: 500; display: flex; flex-wrap: wrap; gap: 6px; }
    .sep { color: var(--ecms-text-3); }
    .current { margin: 0; display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2); font: var(--ecms-font-caption); color: var(--ecms-text-2);
      .g { color: var(--ecms-text-2); margin-inline-start: 4px; } }
    .search-row { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .search { flex: 1; min-inline-size: 0; }
    .list {
      display: flex; flex-direction: column; gap: 2px; max-block-size: min(46dvh, 380px); overflow-y: auto; overscroll-behavior: contain;
      padding: 4px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
    }
    /* flex: none: in the height-capped list a row never shrinks (it scrolls instead) */
    .list > * { flex: none; }
    .row { inline-size: 100%; box-sizing: border-box; border-radius: var(--ecms-radius-s); text-align: start; cursor: pointer;
      transition: background-color var(--ecms-dur) var(--ecms-ease); }
    .row:hover { background: var(--ecms-surface-2); }
    .row.on { background: var(--ecms-ink-soft); box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-ink); }
    .row:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .row.none { border-block-end: 1px dashed var(--ecms-border); border-end-start-radius: 0; border-end-end-radius: 0; margin-block-end: 2px; }
    .mark { display: grid; place-items: center; flex: none; inline-size: 32px; block-size: 32px; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface-2); color: var(--ecms-text-2); tui-icon { font-size: 16px; } }
    .row.on .mark { background: var(--ecms-ink); color: var(--ecms-on-ink); }
    /* a box as wide as its text, on the start edge: an English name in the Arabic UI keeps its own direction */
    .name { align-self: flex-start; font-weight: 500; overflow-wrap: anywhere; }
    .meta { display: flex; flex-wrap: wrap; gap: 4px 10px; }
    .short { font-weight: 500; color: var(--ecms-text); }
    .dates { font-variant-numeric: tabular-nums; }
    .tick { color: var(--ecms-ink); font-size: 18px; flex: none; }
    .skel { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; }
    .sk-title { inline-size: 60%; } .sk-sub { inline-size: 35%; }
    .groups { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); padding: 8px 12px 12px; padding-inline-start: 56px;
      background: var(--ecms-ink-soft); border-radius: 0 0 var(--ecms-radius-s) var(--ecms-radius-s); margin-block-start: -2px; }
    .groups-label { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .req { color: var(--ecms-signal); }
    .need { flex-basis: 100%; color: var(--ecms-warn); font: var(--ecms-font-caption); }
    .empty, .truncated { margin: 0; padding: 12px; color: var(--ecms-text-2); font: var(--ecms-font-caption); text-align: center; }
    .truncated { display: flex; align-items: center; justify-content: center; gap: 6px; }
    .grow { flex: 1; align-self: center; }
    .scopes { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0;
      legend { padding: 0; margin-block-end: var(--ecms-space-2); font: var(--ecms-font-label); color: var(--ecms-text-2); } }
    .scope { display: flex; align-items: center; gap: var(--ecms-space-2); cursor: pointer; }
    .count { margin-inline-start: 6px; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-2); }
    .spacer { flex: 1; }
    .clear { color: var(--ecms-bad); }
    @media (max-width: 599.98px) {
      .actions { .spacer { flex-basis: 100%; block-size: 0; } button:not(.clear) { flex: 1; } }
      .groups { padding-inline-start: 12px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CoursePickerDialog {
  protected readonly ctx = dialogContext<CoursePickerData, LmsMappingsUpdateResult>();
  protected readonly data = this.ctx.data;
  protected readonly TID = TID;
  protected readonly scopes = PICKER_SCOPES;
  private api = inject(LmsApi);
  private toast = inject(Toast);

  readonly catalog = signal<LmsCatalogResponse | null>(null);
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly catalogError = signal<string | null>(null);
  readonly query = signal('');
  readonly courseId = signal<number | null>(null);
  readonly groupId = signal<number | null>(null);
  readonly noCourse = signal(false);
  readonly scope = signal<PickerScope>('month');
  readonly busy = signal(false);

  readonly current = computed(() => findCell(this.data.grid, this.data.cell)?.mapping ?? null);
  readonly currentText = computed(() => {
    const c = this.current();
    return c && c.courseId !== null ? chipText(c) : null;
  });
  readonly shown = computed(() => filterCatalog(this.catalog()?.courses ?? [], this.query(), searchDate));
  readonly course = computed<LmsCatalogCourse | null>(() => this.catalog()?.courses.find((c) => c.id === this.courseId()) ?? null);
  readonly action = computed<PickerAction | null>(() => {
    if (this.noCourse()) return { kind: 'set', courseId: null, groupId: null };
    const c = this.course();
    if (!c || !choiceComplete(c, false, this.groupId())) return null;
    return { kind: 'set', courseId: c.id, groupId: c.groups.length ? this.groupId() : null };
  });
  readonly affected = computed(() => {
    const a = this.action();
    return a ? activeAffected(this.data.grid, this.data.cell, this.scope(), a) : 0;
  });
  readonly canSave = computed(() => !!this.action() && !this.busy());

  constructor() {
    // start on the cell's current choice
    const m = this.current();
    if (m) {
      if (m.courseId === null) this.noCourse.set(true);
      else {
        this.courseId.set(m.courseId);
        this.groupId.set(m.groupId);
      }
    }
    void this.loadCatalog(false);
  }

  protected scopeKey(s: PickerScope): string {
    if (s === 'grades') return this.data.cell.subjectId == null ? 'lms.picker.scopes.grades' : 'lms.picker.scopes.gradesSubject';
    return `lms.picker.scopes.${s}`;
  }

  /** cells a scope covers (shown as a count when more than one) */
  protected scopeCount(s: PickerScope): number {
    return scopeCells(this.data.grid, this.data.cell, s).length;
  }

  async loadCatalog(refresh: boolean): Promise<void> {
    (refresh ? this.refreshing : this.loading).set(true);
    this.catalogError.set(null);
    try {
      this.catalog.set(await firstValueFrom(this.api.catalog(this.data.catalogScope, refresh)));
      // the mapped course left the catalog: keep it chosen only if it is still there
      if (this.courseId() !== null && !this.course()) {
        this.courseId.set(null);
        this.groupId.set(null);
      }
    } catch (e) {
      this.catalogError.set(this.toast.message(e));
    } finally {
      (refresh ? this.refreshing : this.loading).set(false);
    }
  }

  pickNone(): void {
    this.noCourse.set(true);
    this.courseId.set(null);
    this.groupId.set(null);
  }

  pickCourse(c: LmsCatalogCourse): void {
    this.noCourse.set(false);
    if (this.courseId() !== c.id) this.groupId.set(c.groups.length === 1 ? c.groups[0]!.id : null);
    this.courseId.set(c.id);
  }

  async confirm(): Promise<void> {
    const a = this.action();
    if (a) await this.submit(a);
  }

  async clear(): Promise<void> {
    await this.submit({ kind: 'clear' });
  }

  private async submit(action: PickerAction): Promise<void> {
    const body = expandSelection(this.data.grid, this.data.cell, this.scope(), action);
    if (!updateSize(body)) {
      this.ctx.dismiss();
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const r = await firstValueFrom(this.api.saveMappings(body));
      this.ctx.busy(false);
      this.ctx.close(r);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
