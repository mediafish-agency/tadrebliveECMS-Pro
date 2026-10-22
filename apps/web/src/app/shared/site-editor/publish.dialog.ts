import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate } from '@taiga-ui/kit';
import { cairoToday, TID, type AnySection } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { Toast } from '../../core/feedback/toast.service';
import { AppDatePipe, NumPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { TimeInput } from '../ui/time-input';
import type { EditorPublishIssue } from './editor-api';
import type { PublishOutcome } from './page-editor.state';
import { groupIssues, type ChangeSummary } from './publish-check';
import { cairoToIso, isFutureEnough } from './schedule';
import { LabelFor } from './label-for';

export interface PublishDialogData {
  /** what is being published (the page or post title) */
  title: string;
  /** the browser's own check (publish-check.ts); the server's answer is added when it refuses */
  issues: EditorPublishIssue[];
  /** null for content without sections (a post, a global) */
  summary: ChangeSummary | null;
  /** what the summary compares with: the live version, the draft as it was opened, or nothing (first publish) */
  baseline: 'published' | 'opened' | 'none';
  /** a publish already scheduled (ISO): a new «نشر» replaces it (the API has no separate cancel) */
  scheduledAt?: string | null;
  /** a section's name / a field's label trail for the issue list */
  sectionName: (id: string) => string;
  fieldName: (sectionId: string | null, path: string) => string;
  sections?: readonly AnySection[];
  /** the «where» of an issue that is not in a section (default «إعدادات الصفحة»; a post says «المقال») */
  pageLevelLabel?: string;
  /** false for a field that is one value in every language (an image, a video): its row names no language */
  perLanguage?: (issue: EditorPublishIssue) => boolean;
  publish: (opts: { publishAt: string | null; note: string | null }) => Promise<PublishOutcome>;
  /** «جدولة النشر» is offered (default true; a center's website publishes now only) */
  canSchedule?: boolean;
  /** the text of an issue code the cms scope does not know (a center's `consent_missing`); null = the cms text */
  issueText?: (code: string) => string | null;
}

export type PublishDialogResult = { done: 'published' | 'scheduled' } | { goto: string | null } | { stale: true };

/**
 * «نشر» (docs/SAAS-DESIGN.md §5.3): what changes compared with the live version, every problem that blocks publishing
 * (each one jumps to its section), then «نشر الآن» or «جدولة النشر» (a date and time in Egypt's clock) with an
 * optional note kept with the version.
 */
@Component({
  selector: 'ecms-publish-dialog',
  imports: [
    FormsModule, ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiInputDate,
    TuiLabel, LabelFor, TuiRadio, TuiTextfield, TimeInput, AppDatePipe, NumPipe,
  ],
  template: `
    <div class="dialog-form">
      @if (d.summary; as s) {
        <section class="summary" aria-labelledby="pub-sum">
          <h3 id="pub-sum">{{ 'cms.publish.changes' | transloco }}</h3>
          @if (d.baseline === 'none') {
            <p class="muted">{{ 'cms.publish.firstPublish' | transloco: { n: (s.added.length | num) } }}</p>
          } @else if (s.none) {
            <p class="muted">{{ (d.baseline === 'opened' ? 'cms.publish.noChangesSinceOpened' : 'cms.publish.noChanges') | transloco }}</p>
          } @else {
            @if (d.baseline === 'opened') { <p class="note">{{ 'cms.publish.sinceOpened' | transloco }}</p> }
            <ul class="changes">
              @for (x of s.added; track x.id) { <li><tui-icon icon="@tui.plus" class="add" />{{ 'cms.publish.added' | transloco }}: {{ d.sectionName(x.id) }}</li> }
              @for (x of s.changed; track x.id) { <li><tui-icon icon="@tui.pencil" />{{ 'cms.publish.changed' | transloco }}: {{ d.sectionName(x.id) }}</li> }
              @for (x of s.removed; track x.id) { <li><tui-icon icon="@tui.minus" class="del" />{{ 'cms.publish.removed' | transloco }}: {{ d.sectionName(x.id) }}</li> }
              @if (s.reordered) { <li><tui-icon icon="@tui.arrow-up-down" />{{ 'cms.publish.reordered' | transloco }}</li> }
              @if (s.seo) { <li><tui-icon icon="@tui.search" />{{ 'cms.publish.seoChanged' | transloco }}</li> }
            </ul>
          }
        </section>
      }

      @if (issues().length) {
        <section class="issues" aria-labelledby="pub-iss" role="alert">
          <h3 id="pub-iss"><tui-icon icon="@tui.circle-alert" />{{ 'cms.publish.issuesTitle' | transloco: { n: (grouped().length | num) } }}</h3>
          <ul>
            @for (g of grouped(); track $index) {
              <li>
                <button type="button" class="issue" (click)="ctx.close({ goto: g.issue.sectionId })">
                  <span class="where">{{ g.issue.sectionId ? d.sectionName(g.issue.sectionId) : (d.pageLevelLabel ?? ('cms.publish.pageLevel' | transloco)) }}</span>
                  <span class="what">{{ d.fieldName(g.issue.sectionId, g.issue.path) }}@if (g.langs.length) { · {{ ('cms.inspector.in.' + (g.langs.length > 1 ? 'both' : g.langs[0])) | transloco }} }</span>
                  <span class="why">{{ issueWhy(g.issue.code) }}</span>
                </button>
              </li>
            }
          </ul>
        </section>
      } @else {
        <p class="ok"><tui-icon icon="@tui.circle-check" />{{ 'cms.publish.noIssues' | transloco }}</p>
      }

      @if (d.scheduledAt) {
        <p class="notice info sched"><tui-icon icon="@tui.calendar-clock" />
          <span>{{ 'cms.publish.alreadyScheduled' | transloco: { at: (d.scheduledAt | appDate: 'datetime') } }}</span></p>
      }
      @if (d.canSchedule !== false) {
      <fieldset class="when">
        <legend class="label">{{ 'cms.publish.when' | transloco }}</legend>
        <label class="opt"><input tuiRadio type="radio" name="when" value="now" [ngModel]="mode()" (ngModelChange)="mode.set($event)" />{{ 'cms.publish.now' | transloco }}</label>
        <label class="opt"><input tuiRadio type="radio" name="when" value="later" [ngModel]="mode()" (ngModelChange)="mode.set($event)" />{{ 'cms.publish.later' | transloco }}</label>
        @if (mode() === 'later') {
          <div class="later">
            <tui-textfield>
              <label tuiLabel>{{ 'cms.publish.date' | transloco }}</label>
              <input tuiInputDate [formControl]="date" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <ecms-time-input [formControl]="time" [label]="'cms.publish.time' | transloco" [required]="true" />
          </div>
          @if (scheduleError()) { <tui-error [error]="'cms.publish.pastTime' | transloco" /> }
          <small class="hint">{{ 'cms.publish.cairoTime' | transloco }}</small>
        }
      </fieldset>
      }

      <tui-textfield>
        <label tuiLabel>{{ 'cms.publish.note' | transloco }}</label>
        <input tuiInput maxlength="200" autocomplete="off" [ngModel]="note()" (ngModelChange)="note.set($event)" />
      </tui-textfield>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        @if (mode() === 'now') {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.send" [loading]="busy()" [disabled]="!!issues().length"
                  [attr.data-testid]="TID.cms.publishNow" (click)="go()">{{ 'cms.publish.now' | transloco }}</button>
        } @else {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.calendar-clock" [loading]="busy()" [disabled]="!!issues().length || !scheduleIso()"
                  [attr.data-testid]="TID.cms.schedule" (click)="go()">{{ 'cms.publish.later' | transloco }}</button>
        }
      </div>
    </div>
  `,
  styles: `
    h3 { display: flex; align-items: center; gap: 6px; margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-subheading); }
    .muted, .note { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .note { margin-block-end: var(--ecms-space-2); }
    .changes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font: var(--ecms-font-body); }
    .changes li { display: flex; align-items: center; gap: 6px; }
    .changes tui-icon { font-size: 16px; color: var(--ecms-text-2); }
    .changes .add { color: var(--ecms-ok); }
    .changes .del { color: var(--ecms-bad); }
    .issues { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-bad-bg); }
    .issues h3 { color: var(--ecms-bad); }
    .issues ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-block-size: 240px; overflow: auto; }
    .issue { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; inline-size: 100%; padding: 6px 8px; border: 0; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; text-align: start; cursor: pointer; }
    .issue:hover { box-shadow: inset 0 0 0 1px var(--ecms-bad); }
    .where { font: var(--ecms-font-label); }
    .what { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .why { font: var(--ecms-font-caption); color: var(--ecms-bad); }
    .ok { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-ok); }
    .when { display: flex; flex-direction: column; gap: var(--ecms-space-2); margin: 0; padding: 0; border: 0; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .opt { display: flex; align-items: center; gap: var(--ecms-space-2); min-block-size: 32px; cursor: pointer; }
    .later { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    @media (max-width: 479.98px) { .later { grid-template-columns: minmax(0, 1fr); } }
    .hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .sched { margin: 0; align-items: flex-start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublishDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<PublishDialogData, PublishDialogResult>();
  protected readonly d = this.ctx.data;
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly mode = signal<'now' | 'later'>('now');
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly serverIssues = signal<EditorPublishIssue[] | null>(null);
  protected readonly issues = computed(() => this.serverIssues() ?? this.d.issues);
  /** one row per field and problem, naming the languages it affects («بالعربية والإنجليزية») */
  protected readonly grouped = computed(() => groupIssues(this.issues(), this.d.perLanguage));
  protected readonly date = new FormControl<string | null>(cairoToday());
  protected readonly time = new FormControl<string | null>('09:00');
  private readonly tick = signal(0);
  protected readonly scheduleIso = computed(() => {
    this.tick();
    const iso = cairoToIso(this.date.value, this.time.value);
    return isFutureEnough(iso) ? iso : null;
  });
  protected readonly scheduleError = computed(() => {
    this.tick();
    return !!this.date.value && !!this.time.value && !this.scheduleIso();
  });

  constructor() {
    this.date.valueChanges.subscribe(() => this.tick.update((n) => n + 1));
    this.time.valueChanges.subscribe(() => this.tick.update((n) => n + 1));
  }

  protected issueWhy(code: string): string {
    return this.d.issueText?.(code) ?? this.i18n.t(`cms.publish.issue.${code}`);
  }

  protected async go(): Promise<void> {
    if (this.busy() || this.issues().length) return;
    const publishAt = this.mode() === 'later' ? this.scheduleIso() : null;
    if (this.mode() === 'later' && !publishAt) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const out = await this.d.publish({ publishAt, note: this.note().trim() || null });
      if (out.ok) return this.ctx.close({ done: publishAt ? 'scheduled' : 'published' });
      if (out.reason === 'stale') return this.ctx.close({ stale: true });
      if (out.reason === 'issues') {
        this.serverIssues.set(out.issues.length ? out.issues : [{ sectionId: null, path: '', lang: null, code: 'required' }]);
        return;
      }
      this.toast.error(out.error, 'cms.publish.failed');
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
