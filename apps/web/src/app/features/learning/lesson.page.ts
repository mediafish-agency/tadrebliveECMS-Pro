import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiInputNumber, TuiProgress, TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import {
  LRN_TID, LRN_UPLOAD_LIMITS, type LrnLessonDto, type LrnMediaDto, type LrnPublishCheck, type LrnQuizRow, type LrnRelease,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { LrnContent } from '../../shared/learning-content/lrn-content';
import { LrnEditor } from '../../shared/learning-editor/lrn-editor';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { FileDrop } from '../../shared/ui/file-drop';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { LrnBackLink } from './ui/back-link';
import type { LeavableLearningPage } from './learning-access';
import { LESSON_KIND_ICONS, LESSON_STATUS_OPTIONS, MEDIA_STATUS_OPTIONS, QUIZ_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_EDIT_SCOPES } from './learning.scope';
import { canPreviewFree, changedFields, hasNotes, lessonForm, lessonPatch, titleMissing, youtubeId, youtubeWatchUrl, type LessonForm } from './lesson-model';
import { LrnUploader, pdfRefusal } from './lrn-upload';
import { LrnVideoLesson } from './video-lesson';
import { publishCheckText } from './publish-checks';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

const AUTOSAVE_MS = 2000;

/**
 * OWNER: L-W2. /learning/lessons/:id — the lesson editor (docs/PHASE9-LMS-PLAN.md §9.1), by kind:
 *  - text: the content editor, full width (L-W1's <ecms-lrn-editor>);
 *  - YouTube: a link → the video id; the preview opens the video on YouTube (the staff app embeds no third-party frame);
 *  - PDF: the upload (progress) → «فتح الملف», «السماح بالتنزيل»;
 *  - quiz: a published quiz of the course, or «اختبار جديد» (the quiz builder);
 *  - video (Phase 9b, video-core): upload → processing → the ready preview (video-lesson.ts) and «عدد مرات المشاهدة»;
 *    a notice while protected video is off for the center.
 * For every kind: the bilingual title, the notes (all but text), «معاينة مجانية» (YouTube / text), the release (now /
 * from a date; drip and «بعد الحصة رقم» come with P2), «المدة». A DRAFT autosaves 2 s after the last change; a
 * published lesson saves with «حفظ». «تعديلات غير محفوظة: {{n}}» and the leave guard keep work; a stale save (409
 * learn_stale) offers to reload. «نشر» runs the content check first and lists what blocks it.
 */
@Component({
  selector: 'ecms-learning-lesson-page',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiInputDate, TuiInputNumber, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiProgress, TuiRadio,
    TuiSegmented, TuiSwitch, TuiTextfield, AppDatePipe, PageHeader, LrnBackLink, LrnContent, LrnEditor, BilingualText, FileDrop, StatusBadge, LrnVideoLesson,
  ],
  providers: [LEARNING_EDIT_SCOPES],
  styles: [LRN_FORM_STYLES, `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .bar .state { margin-inline-end: auto; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .bar .state.dirty { color: var(--ecms-warn); }
    .bar .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .bar .actions { inline-size: 100%; } }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: var(--ecms-space-4); align-items: start; }
    .side { display: flex; flex-direction: column; gap: var(--ecms-space-4); position: sticky; inset-block-start: 16px; }
    .main { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .kind { display: inline-flex; align-items: center; gap: var(--ecms-space-1); font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .yt { display: grid; gap: var(--ecms-space-3); }
    .yt-facade {
      display: grid; place-items: center; gap: var(--ecms-space-2); aspect-ratio: 16 / 9; max-inline-size: 560px; border-radius: var(--ecms-radius-m);
      background: #111; color: #fff; text-decoration: none; text-align: center; padding: var(--ecms-space-4);
    }
    .yt-facade tui-icon { font-size: 48px; }
    .yt-facade:focus-visible { outline: 3px solid var(--ecms-focus); outline-offset: 2px; }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .file .name { font-weight: 500; overflow-wrap: anywhere; }
    .pdf { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .quiz-pick { display: flex; flex-direction: column; gap: var(--ecms-space-3); align-items: stretch; }
    .quiz-pick > button { align-self: flex-start; }
    .lrn-choice ecms-status-badge { flex: none; align-self: center; }
    .checks { margin: 0; padding-inline-start: 1.2em; display: grid; gap: var(--ecms-space-1); }
    .preview { border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m); padding: var(--ecms-space-4); }
    @media (max-width: 1099.98px) { .grid { grid-template-columns: minmax(0, 1fr); } .side { position: static; } }
  `],
  template: `
    <div class="page enter" [attr.data-testid]="TID.lesson.page">
      @if (load() === 'loading') {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (load() === 'failed') {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.lesson.loadFailed' | transloco }}</span></div>
      } @else if (lesson(); as l) {
        <ecms-lrn-back [link]="['/learning/courses', l.courseId]" [label]="'learning.lesson.backToCourse' | transloco" />
        <ecms-page-header [title]="i18n.l(form().title) || ('learning.lesson.untitled' | transloco)" [pinnable]="false" />

        <div class="card bar" role="region" [attr.aria-label]="'learning.lesson.actions' | transloco">
          <span class="kind"><tui-icon [icon]="kindIcon()" />{{ 'learning.kinds.' + l.kind | transloco }}</span>
          <ecms-status-badge [value]="l.status" [options]="statusOptions" [attr.data-testid]="TID.lesson.status" />
          <span class="state" [class.dirty]="dirty() > 0" aria-live="polite" [attr.data-testid]="TID.lesson.saveState">
            @switch (saveState()) {
              @case ('saving') { {{ 'common.saving' | transloco }} }
              @case ('saved') { {{ 'learning.lesson.saved' | transloco }} }
              @case ('stale') { {{ 'learning.lesson.stale' | transloco }} }
              @default { @if (dirty() > 0) { {{ 'learning.lesson.unsaved' | transloco: { n: dirty() } }} } }
            }
          </span>
          <span class="actions">
            @if (saveState() === 'stale') {
              <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-cw" (click)="reload()">{{ 'learning.lesson.reload' | transloco }}</button>
            }
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.eye" [attr.aria-pressed]="showPreview()" (click)="showPreview.set(!showPreview())"
                    [attr.data-testid]="TID.lesson.preview">{{ 'learning.lesson.preview' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="secondary" [loading]="saving()" [disabled]="dirty() === 0 || titleIsMissing()" (click)="save()"
                    [attr.data-testid]="TID.lesson.save">{{ 'common.save' | transloco }}</button>
            @if (l.status === 'published') {
              <button tuiButton type="button" size="s" appearance="secondary-destructive" class="danger" [loading]="publishing()" (click)="unpublish()" [attr.data-testid]="TID.lesson.unpublish">{{ 'learning.lesson.unpublish' | transloco }}</button>
            } @else {
              <button tuiButton type="button" size="s" appearance="accent" iconStart="@tui.send" [loading]="publishing()" (click)="publish()" [attr.data-testid]="TID.lesson.publish">{{ 'learning.lesson.publish' | transloco }}</button>
            }
          </span>
        </div>

        @if (checks().length) {
          <div class="notice warn" role="alert" [attr.data-testid]="TID.lesson.checks">
            <tui-icon icon="@tui.circle-alert" />
            <div><strong>{{ 'learning.publish.blocked' | transloco }}</strong>
              <ul class="checks">@for (c of checks(); track $index) { <li>{{ c }}</li> }</ul>
            </div>
          </div>
        }

        <div class="grid">
          <div class="main">
            <section class="card">
              <ecms-bilingual-text [label]="'learning.lesson.title' | transloco" [value]="form().title" [max]="200" [required]="true" path="lesson.title"
                                   [missing]="{ ar: titleIsMissing(), en: false }" [testId]="TID.lesson.title" (valueChange)="patch({ title: $event })" />
            </section>

            @switch (l.kind) {
              @case ('text') {
                <section class="card" [attr.aria-label]="'learning.lesson.body' | transloco">
                  <ecms-lrn-editor [value]="form().body" (valueChange)="patch({ body: $event })" kind="lessonBody" [label]="'learning.lesson.body' | transloco"
                                   [placeholder]="'learning.lesson.bodyPlaceholder' | transloco" [docMedia]="l.docMedia" [testId]="TID.lesson.body" />
                </section>
              }
              @case ('youtube') {
                <section class="card yt">
                  <div class="field">
                    <tui-textfield iconStart="@tui.link" [invalid]="!!ytText() && !ytParsed()">
                      <label tuiLabel for="lrn-lesson-youtube">{{ 'learning.lesson.youtubeLink' | transloco }}</label>
                      <input tuiInput id="lrn-lesson-youtube" dir="ltr" inputmode="url" autocomplete="off" spellcheck="false" [ngModel]="ytText()" (ngModelChange)="setYoutube($event)"
                             [attr.data-testid]="TID.lesson.youtube" />
                    </tui-textfield>
                    @if (ytText() && !ytParsed()) { <tui-error [error]="'learning.lesson.youtubeInvalid' | transloco" /> }
                    @else { <small class="field-hint">{{ 'learning.lesson.youtubeHint' | transloco }}</small> }
                  </div>
                  @if (form().youtubeId; as id) {
                    <a class="yt-facade" [href]="watchUrl(id)" target="_blank" rel="noopener noreferrer">
                      <tui-icon icon="@tui.circle-play" aria-hidden="true" />
                      <span>{{ 'learning.lesson.youtubeOpen' | transloco }}</span>
                      <bdi dir="ltr" class="mono">{{ id }}</bdi>
                    </a>
                  }
                </section>
              }
              @case ('pdf') {
                <section class="card pdf">
                  @if (pdfMedia(); as m) {
                    <div class="file">
                      <tui-icon icon="@tui.file-type" />
                      <span class="name">{{ m.title }}</span>
                      <ecms-status-badge [value]="m.status" [options]="mediaStatusOptions" />
                      <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.external-link" (click)="openPdf(m.id)">{{ 'learning.lesson.openFile' | transloco }}</button>
                      <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.upload" (click)="pdfMedia.set(null)">{{ 'learning.lesson.replaceFile' | transloco }}</button>
                    </div>
                  } @else if (uploading()) {
                    <label class="field">
                      <span class="field-label">{{ 'learning.lesson.uploading' | transloco }}</span>
                      <progress tuiProgressBar size="m" max="100" [value]="progress()" [attr.data-testid]="TID.lesson.upload + '-progress'"></progress>
                    </label>
                  } @else {
                    <ecms-file-drop accept=".pdf,application/pdf" [maxSizeMb]="pdfMaxMb" [label]="'learning.lesson.pdfDrop' | transloco"
                                    [hint]="'learning.lesson.pdfHint' | transloco" [testId]="TID.lesson.upload" (file)="uploadPdf($event)" />
                  }
                  <label class="lrn-toggle">
                    <input tuiSwitch type="checkbox" [ngModel]="form().allowDownload" (ngModelChange)="patch({ allowDownload: !!$event })" [attr.data-testid]="TID.lesson.allowDownload" />
                    <span class="lrn-text"><span class="lrn-label">{{ 'learning.lesson.allowDownload' | transloco }}</span>
                      <span class="lrn-hint">{{ 'learning.lesson.allowDownloadHint' | transloco }}</span></span>
                  </label>
                </section>
              }
              @case ('quiz') {
                <section class="card quiz-pick">
                  <h2 class="lrn-title" id="lrn-quiz-pick">{{ 'learning.lesson.quizPick' | transloco }}</h2>
                  @if (quizzes().length) {
                    <div class="lrn-choices one" role="radiogroup" aria-labelledby="lrn-quiz-pick">
                      @for (q of quizzes(); track q.id) {
                        <label class="lrn-choice" [class.on]="form().quizId === q.id">
                          <input tuiRadio type="radio" name="quiz" [value]="q.id" [ngModel]="form().quizId" (ngModelChange)="patch({ quizId: q.id })" [attr.data-testid]="TID.lesson.quizOption" />
                          <span class="lrn-text"><span class="lrn-label">{{ i18n.l(q.title) }}</span>
                            <span class="lrn-hint">{{ 'learning.quizzes.items' | transloco: { n: q.items } }}</span></span>
                          <ecms-status-badge [value]="q.status" [options]="quizStatusOptions" />
                        </label>
                      }
                    </div>
                  } @else {
                    <p class="hint">{{ 'learning.lesson.noQuizzes' | transloco }}</p>
                  }
                  <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" [loading]="creatingQuiz()"
                          (click)="newQuiz()" [attr.data-testid]="TID.lesson.newQuiz">{{ 'learning.lesson.newQuiz' | transloco }}</button>
                </section>
              }
              @case ('video') {
                <!-- Phase 9b (video-core): upload → processing → the ready preview (video-lesson.ts) -->
                <section class="card">
                  @if (videoOn()) {
                    <ecms-lrn-video-lesson [media]="pdfMedia()" (mediaChange)="onVideo($event)" />
                  } @else {
                    <div class="notice" role="status"><tui-icon icon="@tui.clapperboard" /><span>{{ 'learning.video.off' | transloco }}</span></div>
                  }
                </section>
              }
            }

            @if (notes()) {
              <section class="card stack">
                <h2 class="lrn-title">{{ 'learning.lesson.notes' | transloco }}</h2>
                <ecms-lrn-editor [value]="form().body" (valueChange)="patch({ body: $event })" kind="lessonBody" [label]="'learning.lesson.notes' | transloco"
                                 [placeholder]="'learning.lesson.notesPlaceholder' | transloco" [docMedia]="l.docMedia" />
              </section>
            }

            @if (showPreview()) {
              <section class="card stack" [attr.aria-label]="'learning.lesson.preview' | transloco">
                <h2 class="lrn-title">{{ 'learning.lesson.previewTitle' | transloco }}</h2>
                <div class="preview"><ecms-lrn-content [doc]="form().body" [docMedia]="l.docMedia" /></div>
              </section>
            }
          </div>

          <aside class="side">
            <section class="card stack">
              <h2 class="lrn-title">{{ 'learning.lesson.release' | transloco }}</h2>
              <tui-segmented size="s" class="lrn-seg" [activeItemIndex]="form().release.type === 'date' ? 1 : 0" (activeItemIndexChange)="setRelease($event === 1 ? 'date' : 'now')">
                <button type="button" [attr.data-testid]="TID.lesson.release + '-now'">{{ 'learning.release.now' | transloco }}</button>
                <button type="button" [attr.data-testid]="TID.lesson.release + '-date'">{{ 'learning.release.date' | transloco }}</button>
              </tui-segmented>
              @if (form().release.type === 'date') {
                <tui-textfield>
                  <label tuiLabel for="lrn-lesson-release-at">{{ 'learning.release.dateLabel' | transloco }}</label>
                  <input tuiInputDate id="lrn-lesson-release-at" [ngModel]="releaseDate() || null" (ngModelChange)="setReleaseDate($event)" [attr.data-testid]="TID.lesson.release + '-at'" />
                  <tui-calendar *tuiDropdown />
                </tui-textfield>
              }
              <tui-textfield>
                <label tuiLabel for="lrn-lesson-duration">{{ 'learning.lesson.duration' | transloco }}</label>
                <input tuiInputNumber id="lrn-lesson-duration" [min]="0" [max]="600" [ngModel]="form().durationMin" (ngModelChange)="setDuration($event)" [attr.data-testid]="TID.lesson.page + '-duration'" />
              </tui-textfield>
              @if (l.kind === 'video') {
                <!-- Phase 9b (video-core): «عدد مرات المشاهدة» (empty = no limit) -->
                <tui-textfield>
                  <label tuiLabel for="lrn-lesson-max-views">{{ 'learning.video.maxViews' | transloco }}</label>
                  <input tuiInputNumber id="lrn-lesson-max-views" [min]="1" [max]="50" [ngModel]="form().maxViews" (ngModelChange)="patch({ maxViews: $event === null || $event === '' ? null : +$event })"
                         data-testid="lrn-lesson-max-views" />
                </tui-textfield>
                <small class="field-hint">{{ 'learning.video.maxViewsHint' | transloco }}</small>
              }
              @if (freePreviewAllowed()) {
                <label class="lrn-toggle">
                  <input tuiSwitch type="checkbox" [ngModel]="form().freePreview" (ngModelChange)="patch({ freePreview: !!$event })" [attr.data-testid]="TID.lesson.freePreview" />
                  <span class="lrn-text"><span class="lrn-label">{{ 'learning.lesson.freePreview' | transloco }}</span>
                    <span class="lrn-hint">{{ 'learning.lesson.freePreviewHint' | transloco }}</span></span>
                </label>
              }
            </section>
            <section class="card">
              <dl class="kv">
                <dt>{{ 'learning.lesson.updated' | transloco }}</dt><dd>{{ l.updatedAt | appDate: 'datetime' }}</dd>
              </dl>
            </section>
          </aside>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningLessonPage implements LeavableLearningPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly uploader = inject(LrnUploader);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  private readonly id = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  protected readonly statusOptions = LESSON_STATUS_OPTIONS;
  protected readonly mediaStatusOptions = MEDIA_STATUS_OPTIONS;
  protected readonly pdfMaxMb = Math.floor(LRN_UPLOAD_LIMITS.pdfMaxBytes / 1_000_000);

  protected readonly load = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly lesson = signal<LrnLessonDto | null>(null);
  private readonly saved = signal<LessonForm | null>(null);
  protected readonly form = signal<LessonForm>({ title: { ar: '', en: '' }, body: null, youtubeId: null, mediaId: null, quizId: null, durationMin: null, freePreview: false, allowDownload: false, release: { type: 'now' }, maxViews: null });
  protected readonly saveState = signal<'idle' | 'saving' | 'saved' | 'stale'>('idle');
  protected readonly saving = computed(() => this.saveState() === 'saving');
  protected readonly publishing = signal(false);
  protected readonly checks = signal<string[]>([]);
  protected readonly showPreview = signal(false);
  protected readonly ytText = signal('');
  protected readonly ytParsed = computed(() => youtubeId(this.ytText()));
  protected readonly pdfMedia = signal<LrnMediaDto | null>(null);
  protected readonly uploading = signal(false);
  protected readonly progress = signal(0);
  protected readonly quizzes = signal<LrnQuizRow[]>([]);
  protected readonly quizStatusOptions = QUIZ_STATUS_OPTIONS;
  protected readonly creatingQuiz = signal(false);

  protected readonly dirty = computed(() => {
    const s = this.saved();
    return s ? changedFields(s, this.form()).length : 0;
  });
  protected readonly titleIsMissing = computed(() => titleMissing(this.form().title));
  private readonly appContext = inject(AppContext);
  /** Phase 9b (video-core): protected video is on for the center (the boot's learning.video) */
  protected readonly videoOn = computed(() => this.appContext.learning()?.video === true);
  protected readonly kindIcon = computed(() => LESSON_KIND_ICONS[this.lesson()?.kind ?? 'text']);
  protected readonly notes = computed(() => !!this.lesson() && hasNotes(this.lesson()!.kind));
  protected readonly freePreviewAllowed = computed(() => !!this.lesson() && canPreviewFree(this.lesson()!.kind));
  protected readonly releaseDate = computed(() => { const r = this.form().release; return r.type === 'date' ? r.at.slice(0, 10) : ''; });

  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    void this.reload();
    // a draft autosaves AUTOSAVE_MS after the last change (a published lesson waits for «حفظ»)
    effect(() => {
      const n = this.dirty();
      const draft = this.lesson()?.status === 'draft';
      untracked(() => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = n > 0 && draft && !this.titleIsMissing() && this.saveState() !== 'stale' ? setTimeout(() => void this.save(), AUTOSAVE_MS) : null;
      });
    });
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
  }

  protected async reload(): Promise<void> {
    this.load.set(this.lesson() ? 'ready' : 'loading');
    try {
      const l = await this.api.lesson(this.id);
      this.apply(l);
      this.ytText.set(l.youtubeId ?? '');
      this.pdfMedia.set(l.media);
      this.saveState.set('idle');
      this.load.set('ready');
      if (l.kind === 'quiz') this.quizzes.set(await this.api.quizzes({ courseId: l.courseId }).catch(() => []));
    } catch {
      this.load.set('failed');
    }
  }

  private apply(l: LrnLessonDto): void {
    this.lesson.set(l);
    const f = lessonForm(l);
    this.saved.set(f);
    this.form.set(f);
  }

  protected patch(p: Partial<LessonForm>): void {
    this.form.update((f) => ({ ...f, ...p }));
    if (this.saveState() === 'saved') this.saveState.set('idle');
    this.checks.set([]);
  }

  protected setYoutube(text: string): void {
    this.ytText.set(text);
    const id = youtubeId(text);
    if (id || !text.trim()) this.patch({ youtubeId: id });
  }

  protected setRelease(type: 'now' | 'date'): void {
    const release: LrnRelease = type === 'now' ? { type: 'now' } : { type: 'date', at: this.releaseDate() || new Date().toISOString().slice(0, 10) };
    this.patch({ release });
  }

  protected setReleaseDate(v: string | null): void {
    if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) this.patch({ release: { type: 'date', at: v } });
  }

  protected setDuration(v: unknown): void {
    const n = v === '' || v === null ? null : Number(v);
    this.patch({ durationMin: n === null || !Number.isFinite(n) || n < 0 ? null : Math.min(600, Math.round(n)) });
  }

  protected watchUrl = youtubeWatchUrl;

  /** Save what changed (409 learn_stale: someone else saved — offer to reload). */
  async save(): Promise<boolean> {
    const l = this.lesson();
    const s = this.saved();
    if (!l || !s || this.saving()) return false;
    const now = this.form();
    if (!changedFields(s, now).length) return true;
    if (titleMissing(now.title)) return false;
    this.saveState.set('saving');
    try {
      const fresh = await this.api.patchLesson(l.id, lessonPatch(s, now, l.rowVersion));
      this.lesson.set(fresh);
      // keep what was typed during the save; the saved state is what the server now holds
      this.saved.set(lessonForm(fresh));
      this.form.set({ ...lessonForm(fresh), ...this.pendingSince(now) });
      this.saveState.set('saved');
      return true;
    } catch (e) {
      if ((e as { status?: number; error?: { code?: string } })?.error?.code === 'learn_stale') this.saveState.set('stale');
      else {
        this.saveState.set('idle');
        this.toast.error(e);
      }
      return false;
    }
  }

  /** Fields changed after `sent` was taken (typing while a save was in flight). */
  private pendingSince(sent: LessonForm): Partial<LessonForm> {
    const cur = this.form();
    const out: Partial<LessonForm> = {};
    for (const k of changedFields(sent, cur)) (out as Record<string, unknown>)[k] = cur[k];
    return out;
  }

  protected async publish(): Promise<void> {
    const l = this.lesson();
    if (!l) return;
    if (this.dirty() && !(await this.save())) return;
    this.publishing.set(true);
    this.checks.set([]);
    try {
      if (l.kind === 'text' || this.form().body) {
        const c = await this.api.contentCheck({ doc: this.form().body ?? { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph' }] }, kind: 'lessonBody' });
        if (!c.ok) {
          this.checks.set(c.issues.map((i) => this.i18n.t(`learning.editor.issues.${i.code}`)));
          return;
        }
      }
      this.apply(await this.api.publishLesson(l.id));
      this.toast.success(this.i18n.t('learning.lesson.published'));
    } catch (e) {
      const err = (e as { error?: { code?: string; details?: { checks?: LrnPublishCheck[] } } }).error;
      if (err?.code === 'learn_publish_blocked' && err.details?.checks) this.checks.set(err.details.checks.map((c) => publishCheckText(c, this.i18n)));
      else this.toast.error(e);
    } finally {
      this.publishing.set(false);
    }
  }

  protected async unpublish(): Promise<void> {
    const l = this.lesson();
    if (!l || !(await this.confirm.ask({ title: this.i18n.t('learning.lesson.unpublishTitle'), message: this.i18n.t('learning.lesson.unpublishMessage'), danger: true }))) return;
    this.publishing.set(true);
    try {
      this.apply(await this.api.unpublishLesson(l.id));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.publishing.set(false);
    }
  }

  protected async uploadPdf(file: File): Promise<void> {
    const refusal = pdfRefusal(file);
    if (refusal) return void this.toast.error({ message: this.i18n.t(`learning.upload.${refusal}`) });
    this.uploading.set(true);
    this.progress.set(0);
    try {
      const m = await this.uploader.pdf(file, (f) => this.progress.set(Math.round(f * 100)));
      this.pdfMedia.set(m);
      this.patch({ mediaId: m.id });
      if (!this.form().title.ar.trim()) this.patch({ title: { ...this.form().title, ar: m.title.replace(/\.pdf$/i, '') } });
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.uploading.set(false);
    }
  }

  /** Phase 9b (video-core): a new video for this lesson (its id is saved with the lesson). */
  protected onVideo(m: LrnMediaDto | null): void {
    this.pdfMedia.set(m);
    this.patch({ mediaId: m?.id ?? null });
  }

  protected async openPdf(mediaId: number): Promise<void> {
    try {
      const link = await this.api.mediaFile(mediaId);
      window.open(link.url, '_blank', 'noopener');
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async newQuiz(): Promise<void> {
    const l = this.lesson();
    if (!l) return;
    this.creatingQuiz.set(true);
    try {
      if (this.dirty() && !(await this.save())) return;
      const q = await this.api.createQuiz({ courseId: l.courseId, title: { ...this.form().title } });
      this.patch({ quizId: q.id });
      await this.save();
      await this.router.navigate(['/learning/quizzes', q.id]);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.creatingQuiz.set(false);
    }
  }

  async canLeave(): Promise<boolean> {
    if (this.dirty() === 0) return true;
    if (this.lesson()?.status === 'draft' && !this.titleIsMissing() && (await this.save())) return true;
    return this.confirm.ask({ title: this.i18n.t('learning.leave.title'), message: this.i18n.t('learning.leave.message'), confirmText: this.i18n.t('learning.leave.confirm'), danger: true });
  }
}
