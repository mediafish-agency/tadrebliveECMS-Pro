import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiInputNumber, TuiProgress, TuiSegmented, TuiSwitch, TuiTextarea } from '@taiga-ui/kit';
import {
  LRN_EMBED_ERROR_LABELS, LRN_EMBED_PROVIDER_INFO, LRN_TID, LRN_UPLOAD_LIMITS, lrnEmbedHost, type L, type LrnEmbed, type LrnEmbedAspect,
  type LrnEmbedCheckResponse, type LrnEmbedError, type LrnLessonDto, type LrnMediaDto, type LrnPublishCheck, type LrnQuizRow, type LrnRelease,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { LrnContent } from '../../shared/learning-content/lrn-content';
import { LrnEmbedView } from '../../shared/learning-content/lrn-embed';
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
import {
  canPreviewFree, changedFields, embedParse, hasEmbed, hasNotes, lessonForm, lessonPatch, titleMissing, type LessonForm,
} from './lesson-model';
import { LrnUploader, pdfRefusal } from './lrn-upload';
import { LrnQuotaToast } from './lrn-storage-upsell';
import { LrnVideoLesson } from './video-lesson';
import { publishCheckText } from './publish-checks';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

const AUTOSAVE_MS = 2000;
/** The server's check of a paste waits for a pause in typing. */
const EMBED_CHECK_MS = 400;

/** The test ids of the pasted frame (web-local: LRN_TID is step 0's). */
export const LRN_EMBED_TID = {
  section: LRN_TID.lesson.embed, input: 'lrn-lesson-embed-input', platform: 'lrn-lesson-embed-platform', aspect: 'lrn-lesson-embed-aspect', preview: 'lrn-lesson-embed-preview',
} as const;

/** The shapes staff may choose for a video from another platform (21:9 and the audio strips come from the paste). */
const EMBED_ASPECTS: readonly LrnEmbedAspect[] = ['16:9', '4:3', '1:1', '9:16'];
const ASPECT_KEYS: Readonly<Record<string, string>> = { '16:9': 'wide', '4:3': 'classic', '1:1': 'square', '9:16': 'tall' };

/**
 * OWNER: L-W2. /learning/lessons/:id — the lesson editor (docs/PHASE9-LMS-PLAN.md §9.1), by kind:
 *  - text: the content editor, full width (L-W1's <ecms-lrn-editor>);
 *  - YouTube and another platform (Phase 9b, player-embeds): a share link or an embed code is pasted; the editor parses
 *    it as the API will (embed.ts), asks the server's check (`embeds/check`: it also blocks this platform's and the
 *    center's own hosts), names the platform and the host, and previews it behind the press-to-load facade
 *    (shared/learning-content/lrn-embed.ts: no request before the press; the SPA frames https: only while «التعلّم»
 *    runs). A YouTube video belongs to a YouTube lesson, any other platform to «فيديو من منصة أخرى»; the API stores
 *    only its own parse of the text;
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
    TuiSegmented, TuiSwitch, TuiTextarea, TuiTextfield, AppDatePipe, PageHeader, LrnBackLink, LrnContent, LrnEmbedView, LrnEditor, BilingualText, FileDrop, StatusBadge,
    LrnVideoLesson,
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
    .embed-found { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-1) var(--ecms-space-3); margin: 0; font: var(--ecms-font-label); }
    .embed-found .ok { display: inline-flex; align-items: center; gap: var(--ecms-space-1); color: var(--ecms-ok); }
    .embed-preview { display: grid; gap: var(--ecms-space-1); max-inline-size: 560px; }
    .embed-aspect { display: grid; gap: var(--ecms-space-1); overflow-x: auto; max-inline-size: 100%; }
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

            @if (embedKind(); as kind) {
              <section class="card yt" [attr.data-testid]="EMBED_TID.section">
                <div class="field">
                  <tui-textfield [invalid]="embedProblem() !== null">
                    <label tuiLabel for="lrn-lesson-embed">{{ (kind === 'youtube' ? 'learning.lesson.youtubeLink' : 'learning.lesson.embedLink') | transloco }}</label>
                    <textarea tuiTextarea id="lrn-lesson-embed" dir="ltr" [min]="2" [max]="6" autocomplete="off" spellcheck="false" maxlength="4000"
                              [ngModel]="embedText()" (ngModelChange)="setEmbedText($event)"
                              [attr.data-testid]="kind === 'youtube' ? TID.lesson.youtube : EMBED_TID.input"></textarea>
                  </tui-textfield>
                  @if (embedProblem(); as problem) { <tui-error [error]="problem" /> }
                  @else { <small class="field-hint">{{ (kind === 'youtube' ? 'learning.lesson.youtubeHint' : 'learning.lesson.embedHint') | transloco }}</small> }
                </div>
                @if (embedShown(); as e) {
                  <p class="embed-found" [attr.data-testid]="EMBED_TID.platform" [attr.data-provider]="e.provider">
                    <span class="ok"><tui-icon icon="@tui.circle-check" />{{ 'learning.lesson.embedPlatform' | transloco: { platform: i18n.l(platformOf(e)) } }}</span>
                    <span>{{ 'learning.lesson.embedFrom' | transloco }} <bdi dir="ltr" class="mono">{{ hostOf(e) }}</bdi></span>
                    @if (embedChecking()) { <span class="hint">{{ 'learning.lesson.embedChecking' | transloco }}</span> }
                  </p>
                  @if (kind === 'embed' && e.aspect !== 'audio') {
                    <div class="embed-aspect">
                      <span class="field-label" id="lrn-embed-aspect">{{ 'learning.lesson.embedAspect' | transloco }}</span>
                      <tui-segmented size="s" class="lrn-seg" [activeItemIndex]="aspectIndex(e.aspect)" (activeItemIndexChange)="setAspect($event)"
                                     role="group" aria-labelledby="lrn-embed-aspect" [attr.data-testid]="EMBED_TID.aspect">
                        @for (a of embedAspects; track a) { <button type="button">{{ 'learning.lesson.aspects.' + aspectKey(a) | transloco }}</button> }
                      </tui-segmented>
                    </div>
                  }
                  <div class="embed-preview" [attr.data-testid]="EMBED_TID.preview">
                    <ecms-lrn-embed [embed]="e" [title]="i18n.l(form().title)" />
                    <small class="field-hint">{{ 'learning.lesson.embedPreviewHint' | transloco }}</small>
                  </div>
                }
              </section>
            }

            @switch (l.kind) {
              @case ('text') {
                <section class="card" [attr.aria-label]="'learning.lesson.body' | transloco">
                  <ecms-lrn-editor [value]="form().body" (valueChange)="patch({ body: $event })" kind="lessonBody" [label]="'learning.lesson.body' | transloco"
                                   [placeholder]="'learning.lesson.bodyPlaceholder' | transloco" [docMedia]="l.docMedia" [testId]="TID.lesson.body" />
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
                <button type="button" [attr.data-testid]="TID.lesson.releaseOf('now')">{{ 'learning.release.now' | transloco }}</button>
                <button type="button" [attr.data-testid]="TID.lesson.releaseOf('date')">{{ 'learning.release.date' | transloco }}</button>
              </tui-segmented>
              @if (form().release.type === 'date') {
                <tui-textfield>
                  <label tuiLabel for="lrn-lesson-release-at">{{ 'learning.release.dateLabel' | transloco }}</label>
                  <input tuiInputDate id="lrn-lesson-release-at" [ngModel]="releaseDate() || null" (ngModelChange)="setReleaseDate($event)" [attr.data-testid]="TID.lesson.releaseOf('at')" />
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
  private readonly quotaToast = inject(LrnQuotaToast);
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
  protected readonly form = signal<LessonForm>({
    title: { ar: '', en: '' }, body: null, youtubeId: null, mediaId: null, quizId: null, durationMin: null, freePreview: false, allowDownload: false, release: { type: 'now' },
    maxViews: null, embed: null,
  });
  protected readonly saveState = signal<'idle' | 'saving' | 'saved' | 'stale'>('idle');
  protected readonly saving = computed(() => this.saveState() === 'saving');
  protected readonly publishing = signal(false);
  protected readonly checks = signal<string[]>([]);
  protected readonly showPreview = signal(false);
  /* Phase 9b (player-embeds): the pasted frame of a YouTube lesson or of a lesson from another platform */
  protected readonly EMBED_TID = LRN_EMBED_TID;
  protected readonly embedAspects = EMBED_ASPECTS;
  protected readonly embedText = signal('');
  /** the server's check of a text (the truth: it also blocks this platform's and the center's own hosts) */
  private readonly embedServer = signal<{ text: string; r: LrnEmbedCheckResponse } | null>(null);
  protected readonly embedChecking = signal(false);
  protected readonly embedKind = computed(() => {
    const k = this.lesson()?.kind;
    return k && hasEmbed(k) ? k : null;
  });
  private readonly embedLocal = computed(() => {
    const k = this.embedKind();
    return k ? embedParse(this.embedText(), k, location.hostname) : null;
  });
  /** Why the text cannot be saved (null: empty, or it fits the lesson). */
  protected readonly embedProblem = computed<string | null>(() => {
    const k = this.embedKind();
    const local = this.embedLocal();
    const text = this.embedText().trim();
    if (!k || !local || !text) return null;
    const server = this.embedServer();
    const reason = server && server.text === text && !server.r.ok ? server.r.reason : !local.parse.ok ? local.parse.error : null;
    if (reason) return this.i18n.l(LRN_EMBED_ERROR_LABELS[reason as LrnEmbedError] ?? LRN_EMBED_ERROR_LABELS.not_url);
    if (!local.fits) return this.i18n.t(k === 'youtube' ? 'learning.lesson.embedNotYoutube' : 'learning.lesson.embedIsYoutube');
    return null;
  });
  /** The frame the preview shows: the paste's (the server's answer once it came), with the chosen shape. */
  protected readonly embedShown = computed<LrnEmbed | null>(() => {
    const text = this.embedText().trim();
    const local = this.embedLocal();
    if (!text || !local || this.embedProblem()) return null;
    const server = this.embedServer();
    const e = server && server.text === text && server.r.ok && server.r.embed ? server.r.embed : local.parse.ok ? local.parse.embed : null;
    const aspect = this.form().embed?.aspect ?? null;
    return e && aspect && e.aspect !== 'audio' ? { ...e, aspect } : e;
  });
  private embedTimer: ReturnType<typeof setTimeout> | null = null;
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
    inject(DestroyRef).onDestroy(() => {
      if (this.timer) clearTimeout(this.timer);
      if (this.embedTimer) clearTimeout(this.embedTimer);
    });
  }

  protected async reload(): Promise<void> {
    this.load.set(this.lesson() ? 'ready' : 'loading');
    try {
      const l = await this.api.lesson(this.id);
      this.apply(l);
      this.embedText.set(this.form().embed?.text ?? '');
      this.embedServer.set(null);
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

  /**
   * The paste field: the editor's own parse at once (the preview and the reason), the server's check after a pause.
   * The form (and so the autosave) takes the text only when it parses and fits the lesson's kind, or is emptied.
   */
  protected setEmbedText(text: string): void {
    this.embedText.set(text);
    const f = this.form().embed;
    const local = this.embedLocal();
    if (!f || !local) return;
    if (!text.trim() || local.fits) this.patch({ embed: { ...f, text } });
    if (this.embedTimer) clearTimeout(this.embedTimer);
    const t = text.trim();
    if (!t || !local.parse.ok) return;
    this.embedChecking.set(true);
    this.embedTimer = setTimeout(() => void this.checkEmbed(t), EMBED_CHECK_MS);
  }

  private async checkEmbed(text: string): Promise<void> {
    try {
      const r = await this.api.embedCheck({ input: text });
      if (this.embedText().trim() === text) this.embedServer.set({ text, r });
    } catch {
      // the check is a preview: the save's own parse decides
    } finally {
      if (this.embedText().trim() === text) this.embedChecking.set(false);
    }
  }

  protected setAspect(i: number): void {
    const f = this.form().embed;
    const a = EMBED_ASPECTS[i];
    if (f && a && f.text.trim() && !this.embedProblem()) this.patch({ embed: { ...f, aspect: a } });
  }

  protected aspectIndex(a: LrnEmbedAspect): number {
    return EMBED_ASPECTS.indexOf(a);
  }

  protected aspectKey(a: LrnEmbedAspect): string {
    return ASPECT_KEYS[a] ?? 'wide';
  }

  protected platformOf(e: LrnEmbed): L {
    return LRN_EMBED_PROVIDER_INFO[e.provider].label;
  }

  protected hostOf(e: LrnEmbed): string {
    return lrnEmbedHost(e);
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
      if (this.embedText() === now.embed?.text) this.embedText.set(this.form().embed?.text ?? '');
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
      else if (err?.code === 'learn_embed_notice_required') this.checks.set([this.i18n.t('learning.publish.checks.embed_notice')]);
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
      // Phase 10 (W1): a full learning storage offers «زيادة المساحة» (the owner) / «اطلب من مالك المركز»
      if (!this.quotaToast.show(e)) this.toast.error(e);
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
