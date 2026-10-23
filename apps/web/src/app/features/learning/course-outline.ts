import { CdkDrag, CdkDragHandle, CdkDropList, CdkDropListGroup, moveItemInArray, transferArrayItem, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, Injector, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { TuiBadge } from '@taiga-ui/kit';
import {
  LRN_EMBED_PROVIDER_INFO, LRN_LESSON_KINDS, LRN_TID, type L, type LrnCourseDto, type LrnEmbedProvider, type LrnLessonKind, type LrnLessonRow, type LrnUnitDto,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { LESSON_KIND_ICONS, LESSON_STATUS_OPTIONS, MEDIA_STATUS_OPTIONS } from './learning-labels';
import { UnitDialog, type UnitDialogData, type UnitDialogResult } from './unit.dialog';
import { NewLessonDialog, type NewLessonData } from './new-lesson.dialog';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/**
 * OWNER: L-W2. The course builder's «المحتوى» (docs/PHASE9-LMS-PLAN.md §9.1): units and their lessons, reordered by drag
 * (the CDK; a lesson can move to another unit) or by the «أعلى / أسفل» buttons (the keyboard's way), saved as one outline
 * (PUT courseOutline with the course's rowVersion: 409 learn_stale reloads). «إضافة وحدة», «إضافة درس» (video / text /
 * PDF / YouTube / quiz → the lesson editor), a unit's title and release, deleting an empty unit or a lesson.
 */
@Component({
  selector: 'ecms-learning-course-outline',
  imports: [CdkDrag, CdkDragHandle, CdkDropList, CdkDropListGroup, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiDataList, TuiDropdown, TuiIcon, StatusBadge],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .unit { padding: 0; overflow: hidden; }
    .unit-head { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-3) var(--ecms-space-4); border-block-end: 1px solid var(--ecms-border); }
    .unit-head h2 { margin: 0; font: var(--ecms-font-heading); flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
    .unit-head .no { color: var(--ecms-text-3); font: var(--ecms-font-label); }
    .lessons { list-style: none; margin: 0; padding: var(--ecms-space-2); min-block-size: 48px; display: flex; flex-direction: column; gap: 2px; }
    .lesson { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); }
    .lesson:hover { background: var(--ecms-surface-2); }
    .lesson .kind { color: var(--ecms-text-2); font-size: 18px; flex: none; }
    .lesson a { flex: 1; min-inline-size: 0; color: var(--ecms-text); text-decoration: none; font-weight: 500; overflow-wrap: anywhere; }
    .lesson a:hover { text-decoration: underline; }
    .lesson a:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: 4px; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
    .handle { cursor: grab; color: var(--ecms-text-3); display: grid; place-items: center; inline-size: 24px; flex: none; }
    .empty { color: var(--ecms-text-3); font: var(--ecms-font-label); padding: var(--ecms-space-2) var(--ecms-space-3); }
    .cdk-drag-preview { box-shadow: var(--ecms-elevation-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); }
    .cdk-drag-placeholder { opacity: 0.35; }
    .foot { padding: var(--ecms-space-2) var(--ecms-space-4) var(--ecms-space-3); display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .lesson { flex-wrap: wrap; } .chips { inline-size: 100%; justify-content: flex-start; } }
  `],
  template: `
    @if (!course().units.length) {
      <div class="card"><p class="hint">{{ 'learning.outline.empty' | transloco }}</p></div>
    }
    <div cdkDropListGroup class="stack">
      @for (u of units(); track u.id; let ui = $index; let ufirst = $first; let ulast = $last) {
        <section class="card unit" [attr.aria-labelledby]="'lrn-unit-' + u.id" [attr.data-testid]="TID.course.unit">
          <header class="unit-head">
            <span class="no">{{ ui + 1 }}.</span>
            <h2 [id]="'lrn-unit-' + u.id">{{ i18n.l(u.title) }}</h2>
            @if (u.release.type === 'date') { <span tuiBadge appearance="info" size="s">{{ 'learning.release.from' | transloco: { date: u.release.at } }}</span> }
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.arrow-up" [disabled]="ufirst || busy()" (click)="moveUnit(ui, -1)">{{ 'learning.outline.unitUp' | transloco }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.arrow-down" [disabled]="ulast || busy()" (click)="moveUnit(ui, 1)">{{ 'learning.outline.unitDown' | transloco }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.pencil" (click)="editUnit(u)" [attr.data-testid]="TID.course.unitEdit">{{ 'learning.outline.unitEdit' | transloco }}</button>
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [disabled]="busy()" (click)="deleteUnit(u)">{{ 'learning.outline.unitDelete' | transloco }}</button>
          </header>
          <ul class="lessons" cdkDropList [cdkDropListData]="u.lessons" (cdkDropListDropped)="dropped($event, ui)" [attr.aria-label]="i18n.l(u.title)">
            @for (l of u.lessons; track l.id; let li = $index; let lfirst = $first; let llast = $last) {
              <li class="lesson" cdkDrag [cdkDragData]="l" [attr.data-testid]="TID.course.lesson">
                <span class="handle" cdkDragHandle aria-hidden="true"><tui-icon icon="@tui.grip-vertical" /></span>
                <tui-icon class="kind" [icon]="kindIcon(l.kind)" [attr.aria-label]="'learning.kinds.' + l.kind | transloco" role="img" />
                <a [routerLink]="['/learning/lessons', l.id]">{{ i18n.l(l.title) }}</a>
                <span class="chips">
                  @if (l.freePreview) { <span tuiBadge appearance="info" size="s">{{ 'learning.outline.freePreview' | transloco }}</span> }
                  @if (l.kind === 'embed' && l.embedProvider) { <span tuiBadge appearance="neutral" size="s" class="platform">{{ i18n.l(platformLabel(l.embedProvider)) }}</span> }
                  @if (l.mediaStatus && l.mediaStatus !== 'ready') { <ecms-status-badge [value]="l.mediaStatus" [options]="mediaStatusOptions" /> }
                  <ecms-status-badge [value]="l.status" [options]="lessonStatusOptions" />
                </span>
                <span class="actions">
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="(lfirst && ufirst) || busy()" (click)="moveLesson(ui, li, -1)">{{ 'learning.outline.up' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="(llast && ulast) || busy()" (click)="moveLesson(ui, li, 1)">{{ 'learning.outline.down' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="busy()" (click)="deleteLesson(l)">{{ 'learning.outline.lessonDelete' | transloco }}</button>
                </span>
              </li>
            } @empty {
              <li class="empty">{{ 'learning.outline.unitEmpty' | transloco }}</li>
            }
          </ul>
          <div class="foot">
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" [tuiDropdown]="kinds" [tuiDropdownOpen]="menuFor() === u.id" (tuiDropdownOpenChange)="menuFor.set($event ? u.id : null)"
                    [attr.data-testid]="TID.course.addLesson">{{ 'learning.outline.addLesson' | transloco }}</button>
            <ng-template #kinds>
              <tui-data-list [attr.aria-label]="'learning.outline.addLesson' | transloco">
                @for (k of lessonKinds(); track k) {
                  <button tuiOption type="button" (click)="addLesson(u, k)" [attr.data-testid]="TID.course.lessonKind + '-' + k">
                    <tui-icon [icon]="kindIcon(k)" />{{ 'learning.kinds.' + k | transloco }}
                  </button>
                  @if (k === 'youtube') {
                    <!-- Phase 9b (player-embeds): a lesson from another platform, next to YouTube -->
                    <button tuiOption type="button" (click)="addLesson(u, 'embed')" [attr.data-testid]="TID.course.lessonKind + '-embed'">
                      <tui-icon [icon]="kindIcon('embed')" />{{ 'learning.kinds.embed' | transloco }}
                    </button>
                  }
                }
              </tui-data-list>
            </ng-template>
          </div>
        </section>
      }
    </div>
    <div>
      <button tuiButton type="button" size="m" appearance="secondary" iconStart="@tui.plus" [disabled]="busy()" (click)="addUnit()" [attr.data-testid]="TID.course.addUnit">
        {{ 'learning.outline.addUnit' | transloco }}
      </button>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CourseOutline {
  readonly course = input.required<LrnCourseDto>();
  /** the course after a change (the page keeps it) */
  readonly changed = output<LrnCourseDto>();
  /** reload the course (a unit / lesson was added or removed) */
  readonly reload = output<void>();

  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly appContext = inject(AppContext);
  /**
   * The kinds «إضافة درس» offers: «درس فيديو» (Phase 9b, protected video) only while the platform lists the center for
   * protected video (the boot's `learning.video`, the signal the lesson editor's video section reads) — never otherwise.
   */
  protected readonly lessonKinds = computed(() => LRN_LESSON_KINDS.filter((k) => k !== 'video' || this.appContext.learning()?.video === true));
  /** Phase 9b (player-embeds): the platform of a lesson from another platform (the outline's chip) */
  protected platformLabel = (p: LrnEmbedProvider): L => LRN_EMBED_PROVIDER_INFO[p]?.label ?? LRN_EMBED_PROVIDER_INFO.generic.label;
  protected readonly lessonStatusOptions = LESSON_STATUS_OPTIONS;
  protected readonly mediaStatusOptions = MEDIA_STATUS_OPTIONS;
  protected readonly busy = signal(false);
  /** the unit whose «إضافة درس» menu is open */
  protected readonly menuFor = signal<number | null>(null);
  /** a working copy of the outline (drag moves items in it before the save answers) */
  protected readonly units = computed<LrnUnitDto[]>(() => this.course().units.map((u) => ({ ...u, lessons: [...u.lessons] })));

  protected kindIcon(k: LrnLessonKind): string {
    return LESSON_KIND_ICONS[k];
  }

  protected dropped(e: CdkDragDrop<LrnLessonRow[]>, unitIndex: number): void {
    const units = this.units();
    if (e.previousContainer === e.container) moveItemInArray(e.container.data, e.previousIndex, e.currentIndex);
    else transferArrayItem(e.previousContainer.data, e.container.data, e.previousIndex, e.currentIndex);
    void unitIndex;
    void this.saveOutline(units);
  }

  protected moveUnit(i: number, step: -1 | 1): void {
    const units = this.units();
    moveItemInArray(units, i, i + step);
    void this.saveOutline(units);
  }

  /** a lesson up / down; past the unit's edge it moves to the neighbouring unit */
  protected moveLesson(ui: number, li: number, step: -1 | 1): void {
    const units = this.units();
    const list = units[ui]!.lessons;
    const target = li + step;
    if (target >= 0 && target < list.length) moveItemInArray(list, li, target);
    else {
      const other = units[ui + step];
      if (!other) return;
      const [lesson] = list.splice(li, 1);
      if (step < 0) other.lessons.push(lesson!);
      else other.lessons.unshift(lesson!);
    }
    void this.saveOutline(units);
  }

  private async saveOutline(units: LrnUnitDto[]): Promise<void> {
    this.busy.set(true);
    try {
      const c = await this.api.saveOutline(this.course().id, {
        rowVersion: this.course().rowVersion,
        units: units.map((u) => ({ id: u.id, title: u.title, lessons: u.lessons.map((l) => l.id) })),
      });
      this.changed.emit(c);
    } catch (e) {
      this.toast.error(e);
      this.reload.emit();
    } finally {
      this.busy.set(false);
    }
  }

  protected async addUnit(): Promise<void> {
    const r = await this.dialogs.open<UnitDialogResult, UnitDialogData>(UnitDialog, {
      data: { title: { ar: '', en: '' }, release: { type: 'now' } }, label: this.i18n.t('learning.outline.addUnit'), size: 's', injector: this.injector,
    });
    if (!r) return;
    this.busy.set(true);
    try {
      await this.api.addUnit(this.course().id, r);
      this.reload.emit();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async editUnit(u: LrnUnitDto): Promise<void> {
    const r = await this.dialogs.open<UnitDialogResult, UnitDialogData>(UnitDialog, {
      data: { title: u.title, release: u.release }, label: this.i18n.t('learning.outline.unitEdit'), size: 's', injector: this.injector,
    });
    if (!r) return;
    try {
      await this.api.patchUnit(u.id, r);
      this.reload.emit();
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async deleteUnit(u: LrnUnitDto): Promise<void> {
    if (u.lessons.length) return void this.toast.error({ message: this.i18n.t('learning.outline.unitNotEmpty') });
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.outline.unitDeleteTitle'), danger: true, icon: 'trash-2' }))) return;
    try {
      await this.api.deleteUnit(u.id);
      this.reload.emit();
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async addLesson(u: LrnUnitDto, kind: LrnLessonKind): Promise<void> {
    this.menuFor.set(null);
    const title = await this.dialogs.open<L, NewLessonData>(NewLessonDialog, {
      data: { kind }, label: this.i18n.t('learning.outline.newLesson', { kind: this.i18n.t(`learning.kinds.${kind}`) }), size: 's', injector: this.injector,
    });
    if (!title) return;
    try {
      const l = await this.api.addLesson(u.id, { kind, title });
      await this.router.navigate(['/learning/lessons', l.id]);
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async deleteLesson(l: LrnLessonRow): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.outline.lessonDeleteTitle'), message: this.i18n.l(l.title), danger: true, icon: 'trash-2' }))) return;
    try {
      await this.api.deleteLesson(l.id);
      this.reload.emit();
    } catch (e) {
      this.toast.error(e);
    }
  }
}
