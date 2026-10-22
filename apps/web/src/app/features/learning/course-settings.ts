import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputNumber, TuiSwitch } from '@taiga-ui/kit';
import {
  LRN_COURSE_LIMITS, LRN_SLUG_RE, LRN_TID, LRN_VISIBILITIES, type L, type LrnCourseDto, type LrnCoursePatch, type LrnDoc, type LrnVisibility,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnEditor } from '../../shared/learning-editor/lrn-editor';
import { LrnEditorMedia } from '../../shared/learning-editor/lrn-editor-media';
import { prepareLrnImage } from '../../shared/learning-editor/lrn-image-prepare';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { MediaPrepareError } from '../../shared/site-editor/image-prepare';
import { FileDrop } from '../../shared/ui/file-drop';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { LearningApi } from './learning-api';
import { VISIBILITY_OPTIONS } from './learning-labels';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

interface Form {
  title: L;
  slug: string;
  summary: L;
  description: LrnDoc | null;
  coverMediaId: number | null;
  teacherId: number | null;
  subjectId: number | null;
  gradeId: number | null;
  visibility: LrnVisibility;
  sequential: boolean;
  completionPct: number | null;
  priceText: L;
}

/** The API's placeholder address of a course without one (`draft-<8 hex>`): shown as empty, a public course needs its own. */
const DRAFT_SLUG_RE = /^draft-[0-9a-f]{8}$/;

const formOf = (c: LrnCourseDto): Form => ({
  title: { ...c.title }, slug: DRAFT_SLUG_RE.test(c.slug) ? '' : c.slug, summary: { ...c.summary }, description: c.description, coverMediaId: c.coverMediaId,
  teacherId: c.teacher?.id ?? null, subjectId: c.subject?.id ?? null, gradeId: c.grade?.id ?? null, visibility: c.visibility,
  sequential: c.settings.sequential, completionPct: c.settings.completionPct, priceText: c.settings.priceText ?? { ar: '', en: '' },
});
const EMPTY_FORM: Form = {
  title: { ar: '', en: '' }, slug: '', summary: { ar: '', en: '' }, description: null, coverMediaId: null, teacherId: null, subjectId: null, gradeId: null,
  visibility: 'portal', sequential: false, completionPct: null, priceText: { ar: '', en: '' },
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The PATCH of what changed (pure; course-settings.spec.ts). */
export function coursePatch(saved: Form, now: Form, rowVersion: number): LrnCoursePatch {
  const p: LrnCoursePatch = { rowVersion };
  for (const k of ['title', 'slug', 'summary', 'description', 'coverMediaId', 'teacherId', 'subjectId', 'gradeId', 'visibility'] as const) {
    if (k === 'slug' && !now.slug) continue;
    if (!same(saved[k], now[k])) (p as unknown as Record<string, unknown>)[k] = now[k];
  }
  const settings: NonNullable<LrnCoursePatch['settings']> = {};
  if (saved.sequential !== now.sequential) settings.sequential = now.sequential;
  if (saved.completionPct !== now.completionPct) settings.completionPct = now.completionPct;
  if (!same(saved.priceText, now.priceText)) settings.priceText = now.priceText.ar.trim() || now.priceText.en.trim() ? now.priceText : null;
  if (Object.keys(settings).length) p.settings = settings;
  return p;
}
export type CourseForm = Form;
export { formOf as courseForm };

/**
 * OWNER: L-W2. The course builder's «الإعدادات» (§9.1): title, the site address (slug), summary, description (the content
 * editor), cover, teacher (center-wide staff only), subject, grade, visibility, «إتمام الدروس بالترتيب», the completion
 * share, the price text of the public catalog. Saved with the course's rowVersion (409 learn_stale: reload).
 */
@Component({
  selector: 'ecms-learning-course-settings',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiInputNumber, TuiLabel, TuiRadio, TuiSwitch, TuiTextfield,
    LrnEditor, BilingualText, FileDrop, M2oAutocomplete,
  ],
  styles: [LRN_FORM_STYLES, `
    :host form { gap: var(--ecms-space-4); }
    .cover { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; }
    .cover img { inline-size: 220px; max-inline-size: 100%; aspect-ratio: 16 / 7; object-fit: cover; border-radius: var(--ecms-radius-m); }
    .cover ecms-file-drop { flex: 1 1 260px; max-inline-size: 420px; }
    .form-actions { margin-block-start: var(--ecms-space-2); }
  `],
  template: `
    <form ngNoForm class="card stack" (submit.prevent)="save()" [attr.data-testid]="TID.course.settings">
      <ecms-bilingual-text [label]="'learning.courses.titleLabel' | transloco" [value]="form().title" [max]="limits.titleMax" [required]="true" path="course.title"
                           [missing]="{ ar: !form().title.ar.trim(), en: false }" (valueChange)="patch({ title: $event })" />
      <ecms-bilingual-text kind="textarea" [label]="'learning.course.summary' | transloco" [value]="form().summary" [max]="limits.summaryMax" path="course.summary"
                           [hint]="'learning.course.summaryHint' | transloco" (valueChange)="patch({ summary: $event })" [testId]="TID.course.summary" />
      <div class="field">
        <span class="field-label">{{ 'learning.course.description' | transloco }}</span>
        <ecms-lrn-editor kind="description" [value]="form().description" (valueChange)="patch({ description: $event })" [docMedia]="course().docMedia"
                         [label]="'learning.course.description' | transloco" />
      </div>
      <div class="field">
        <span class="field-label">{{ 'learning.course.cover' | transloco }}</span>
        <div class="cover">
          @if (coverSrc(); as src) { <img [src]="src" [alt]="'learning.course.cover' | transloco" /> }
          <ecms-file-drop accept="image/png,image/jpeg,image/webp" [maxSizeMb]="30" [label]="'learning.course.coverPick' | transloco" (file)="uploadCover($event)" />
          @if (form().coverMediaId) {
            <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" (click)="patch({ coverMediaId: null })">{{ 'learning.course.coverRemove' | transloco }}</button>
          }
        </div>
      </div>
      <div class="form-grid">
        @if (!teacherLimited()) {
          <ecms-m2o-autocomplete model="teacher" name="teacher" [label]="'learning.courses.teacher' | transloco" [hint]="'learning.courses.teacherHint' | transloco"
                                 [initial]="course().teacher ? { id: course().teacher!.id, display: course().teacher!.name } : null"
                                 [ngModel]="form().teacherId" (ngModelChange)="patch({ teacherId: $event })" />
        }
        <ecms-m2o-autocomplete model="subject" name="subject" [label]="'learning.course.subject' | transloco"
                               [initial]="course().subject ? { id: course().subject!.id, display: course().subject!.name } : null"
                               [ngModel]="form().subjectId" (ngModelChange)="patch({ subjectId: $event })" />
        <ecms-m2o-autocomplete model="grade" name="grade" [label]="'learning.course.grade' | transloco"
                               [initial]="course().grade ? { id: course().grade!.id, display: course().grade!.name } : null"
                               [ngModel]="form().gradeId" (ngModelChange)="patch({ gradeId: $event })" />
      </div>
      <fieldset class="lrn-set">
        <legend class="field-label">{{ 'learning.course.visibility' | transloco }}</legend>
        <div class="lrn-choices three" role="radiogroup" [attr.aria-label]="'learning.course.visibility' | transloco">
          @for (v of visibilities; track v) {
            <label class="lrn-choice" [class.on]="form().visibility === v">
              <input tuiRadio type="radio" name="visibility" [value]="v" [ngModel]="form().visibility" (ngModelChange)="patch({ visibility: $event })"
                     [attr.data-testid]="TID.course.visibility + '-' + v" />
              <span class="lrn-text"><span class="lrn-label">{{ i18n.l(visibilityLabel(v)) }}</span></span>
            </label>
          }
        </div>
      </fieldset>
      @if (form().visibility === 'public') {
        <div class="field">
          <tui-textfield [invalid]="!!slugError()">
            <label tuiLabel for="lrn-course-slug">{{ 'learning.course.slug' | transloco }}</label>
            <input tuiInput id="lrn-course-slug" name="slug" dir="ltr" autocomplete="off" spellcheck="false" [maxLength]="limits.slugMax"
                   [ngModel]="form().slug" (ngModelChange)="patch({ slug: $event.trim().toLowerCase() })" [attr.data-testid]="TID.course.slug" />
          </tui-textfield>
          @if (slugError()) { <tui-error [error]="slugError()" /> }
          @else { <small class="field-hint">{{ 'learning.course.slugHint' | transloco }} <bdi dir="ltr">/learn/{{ form().slug || '…' }}</bdi></small> }
        </div>
        <ecms-bilingual-text [label]="'learning.course.priceText' | transloco" [value]="form().priceText" [max]="limits.priceTextMax" path="course.priceText"
                             [hint]="'learning.course.priceTextHint' | transloco" (valueChange)="patch({ priceText: $event })" />
      }
      <label class="lrn-toggle">
        <input tuiSwitch type="checkbox" name="sequential" [ngModel]="form().sequential" (ngModelChange)="patch({ sequential: !!$event })" [attr.data-testid]="TID.course.sequential" />
        <span class="lrn-text"><span class="lrn-label">{{ 'learning.course.sequential' | transloco }}</span>
          <span class="lrn-hint">{{ 'learning.course.sequentialHint' | transloco }}</span></span>
      </label>
      <div class="form-grid">
      <div class="field">
        <tui-textfield>
          <label tuiLabel for="lrn-course-completion">{{ 'learning.course.completionPct' | transloco }}</label>
          <input tuiInputNumber id="lrn-course-completion" name="completion" [min]="50" [max]="100" postfix=" %" [ngModel]="form().completionPct"
                 (ngModelChange)="patch({ completionPct: $event === null || $event === '' ? null : +$event })" />
        </tui-textfield>
        <small class="field-hint">{{ 'learning.course.completionPctHint' | transloco }}</small>
      </div>
      </div>
      <div class="form-actions">
        @if (dirty()) { <span class="hint" role="status">{{ 'learning.lesson.unsaved' | transloco: { n: dirty() } }}</span> }
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!dirty() || !valid()" [attr.data-testid]="TID.course.save">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CourseSettings {
  readonly course = input.required<LrnCourseDto>();
  readonly teacherLimited = input(false);
  readonly changed = output<LrnCourseDto>();
  readonly stale = output<void>();

  protected readonly TID = LRN_TID;
  protected readonly limits = LRN_COURSE_LIMITS;
  protected readonly visibilities = LRN_VISIBILITIES;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly media = inject(LrnEditorMedia);
  private readonly saved = signal<Form | null>(null);
  protected readonly form = signal<Form>(EMPTY_FORM);
  protected readonly busy = signal(false);
  private readonly uploadedCover = signal<string | null>(null);

  protected readonly dirty = computed(() => {
    const s = this.saved();
    if (!s) return 0;
    const p = coursePatch(s, this.form(), 0);
    return Object.keys(p).length - 1 + (p.settings ? Object.keys(p.settings).length - 1 : 0);
  });
  protected readonly slugError = computed(() => {
    const s = this.form().slug;
    if (this.form().visibility !== 'public') return null;
    if (!s) return this.i18n.t('learning.course.slugRequired');
    return LRN_SLUG_RE.test(s) ? null : this.i18n.t('learning.course.slugInvalid');
  });
  protected readonly valid = computed(() => !!this.form().title.ar.trim() && !this.slugError());
  protected readonly coverSrc = computed(() => (this.form().coverMediaId === null ? null : this.uploadedCover() ?? this.course().coverUrl));

  constructor() {
    effect(() => {
      const c = this.course();
      untracked(() => {
        const f = formOf(c);
        this.saved.set(f);
        this.form.set(f);
        this.uploadedCover.set(null);
      });
    });
  }

  /** unsaved changes (the page's leave guard asks) */
  hasChanges(): boolean {
    return this.dirty() > 0;
  }

  protected visibilityLabel(v: LrnVisibility): L {
    return VISIBILITY_OPTIONS.find((o) => o.value === v)!.label;
  }

  protected patch(p: Partial<Form>): void {
    this.form.update((f) => ({ ...f, ...p }));
  }

  protected async uploadCover(file: File): Promise<void> {
    try {
      const prepared = await prepareLrnImage(file, file.name);
      const m = await this.media.upload(prepared);
      this.uploadedCover.set(m.variants?.find((v) => v.w >= 640)?.path ?? m.thumbUrl);
      this.patch({ coverMediaId: m.id });
    } catch (e) {
      if (e instanceof MediaPrepareError) this.toast.error({ message: this.i18n.t(`learning.editor.image.errors.${e.code}`) });
      else this.toast.error(e);
    }
  }

  async save(): Promise<boolean> {
    const s = this.saved();
    if (!s || !this.valid() || this.busy()) return false;
    this.busy.set(true);
    try {
      const c = await this.api.patchCourse(this.course().id, coursePatch(s, this.form(), this.course().rowVersion));
      this.changed.emit(c);
      this.toast.success(this.i18n.t('learning.course.saved'));
      return true;
    } catch (e) {
      if ((e as { error?: { code?: string } }).error?.code === 'learn_stale') this.stale.emit();
      this.toast.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
