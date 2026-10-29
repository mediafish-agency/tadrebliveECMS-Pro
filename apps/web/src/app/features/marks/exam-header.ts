import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { FieldWidget } from '../../engine/form/field';
import { FormStore } from '../../engine/form/form-store';
import { UnsavedRowsError } from './exam-sheet.state';
import { ExamSheetStore } from './exam-sheet.store';

/**
 * The exam page header: the group (link), subject, teacher, date and maximum; the published state with «نشر النتائج» /
 * «إلغاء النشر» (exam:update, with a confirmation); the copies of the same exam in the other groups; the exam's own
 * fields (title, date, maximum, notes) in a collapsible section saved by the shell. A saved edit reloads the sheet.
 */
@Component({
  selector: 'ecms-exam-header',
  imports: [RouterLink, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, TuiStatus, TranslocoDirective, FieldWidget, ...I18N_PIPES],
  template: `
    <div class="head" *transloco="let t" [attr.data-testid]="TID.exam.header">
      @if (exam(); as e) {
        <div class="top">
          <div class="facts">
            <p class="meta">
              <a class="group" [routerLink]="['/m/group', e.groupId]"><tui-icon icon="@tui.users" /><bdi class="trunc">{{ e.groupName }}</bdi></a>
              @if (e.subject) { <span><tui-icon icon="@tui.book-open" />{{ e.subject }}</span> }
              @if (e.teacher) { <span><tui-icon icon="@tui.user" />{{ e.teacher }}</span> }
              <span><tui-icon icon="@tui.calendar" />{{ e.examDate | appDate: 'weekday' }}</span>
              <span class="max"><tui-icon icon="@tui.trophy" />{{ t('marks.exam.max') }}: <bdi class="num">{{ e.maxScore | num }}</bdi></span>
            </p>
            <div class="state" [attr.data-testid]="TID.exam.state">
              @if (e.publishedAt) {
                <span tuiBadge tuiStatus size="m" appearance="positive" [attr.data-testid]="TID.exam.published">{{ t('marks.exam.published') }}</span>
                <span class="when">{{ t('marks.exam.publishedOn', { at: (e.publishedAt | appDate: 'datetime') }) }}@if (e.publishedBy) { · {{ e.publishedBy }} }</span>
              } @else {
                <span tuiBadge tuiStatus size="m" appearance="neutral">{{ t('marks.exam.draft') }}</span>
                <span class="when">{{ t('marks.exam.draftHint') }}</span>
              }
            </div>
          </div>
          @if (canPublish()) {
            <div class="actions">
              @if (e.publishedAt) {
                <button tuiButton type="button" appearance="secondary-destructive" iconStart="@tui.eye-off" [loading]="sheet.publishing()"
                        (click)="unpublish()" [attr.data-testid]="TID.exam.unpublish">{{ t('marks.exam.unpublish') }}</button>
              } @else {
                <button tuiButton type="button" appearance="accent" iconStart="@tui.megaphone" [loading]="sheet.publishing()"
                        (click)="publish()" [attr.data-testid]="TID.exam.publish">{{ t('marks.exam.publish') }}</button>
              }
            </div>
          }
        </div>

        @if (siblings().length) {
          <nav class="siblings" [attr.aria-label]="t('marks.exam.siblings')">
            <span class="sib-label">{{ t('marks.exam.siblings') }}:</span>
            @for (s of siblings(); track s.id) {
              <a class="sib" [routerLink]="['/m/exam', s.id]" [attr.data-testid]="TID.exam.sibling(s.id)">
                <tui-icon [icon]="s.publishedAt ? '@tui.circle-check-big' : '@tui.file-pen-line'" />
                <bdi class="trunc">{{ s.groupName }}</bdi>
              </a>
            }
          </nav>
        }
      } @else {
        <span class="sk" [tuiSkeleton]="true">— — — — — — — — — — — — — — — —</span>
      }

      <details class="details" [attr.data-testid]="TID.exam.details">
        <summary><tui-icon icon="@tui.pencil" />{{ canEdit() ? t('marks.exam.edit') : t('marks.exam.details') }}</summary>
        <div class="grid">
          <ecms-field name="title" />
          <ecms-field name="examDate" />
          <ecms-field name="maxScore" />
          <ecms-field name="notes" class="wide" />
        </div>
      </details>
    </div>
  `,
  styles: `
    :host { display: block; }
    .head { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .top { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--ecms-space-3) var(--ecms-space-4); }
    .facts { display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; flex: 1 1 320px; }
    .meta {
      display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-4); margin: 0; color: var(--ecms-text-2); font-size: 13px;
      span, a { display: inline-flex; align-items: center; gap: 4px; min-inline-size: 0; }
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; }
    }
    .group { color: var(--ecms-link); font-weight: 600; text-decoration: none; max-inline-size: 100%; }
    .group:hover { text-decoration: underline; }
    .max { color: var(--ecms-text); font-weight: 600; }
    .state { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .when { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .siblings { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-1) var(--ecms-space-2); font-size: 13px; }
    .sib-label { color: var(--ecms-text-2); }
    .sib {
      display: inline-flex; align-items: center; gap: 4px; max-inline-size: 100%; min-block-size: 32px; padding: 2px var(--ecms-space-3);
      border-radius: var(--ecms-radius-pill); border: 1px solid var(--ecms-border); color: var(--ecms-text); text-decoration: none;
      tui-icon { font-size: 16px; color: var(--ecms-text-3); flex: none; }
      &:hover { border-color: var(--ecms-border-strong); background: var(--ecms-surface-2); }
    }
    .sk { display: block; block-size: 48px; border-radius: var(--ecms-radius-m); }
    .details { border-block-start: 1px solid var(--ecms-border); padding-block-start: var(--ecms-space-2); }
    .details > summary {
      display: inline-flex; align-items: center; gap: 6px; min-block-size: 44px; cursor: pointer; color: var(--ecms-text-2); font-weight: 600;
      list-style: none; tui-icon { font-size: 16px; }
    }
    .details > summary::-webkit-details-marker { display: none; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-1) var(--ecms-space-4); padding-block: var(--ecms-space-2); }
    .wide { grid-column: 1 / -1; }
    @media (max-width: 599.98px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .actions, .actions button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamHeader {
  protected readonly sheet = inject(ExamSheetStore);
  private store = inject(FormStore);
  private auth = inject(AuthService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  protected readonly exam = computed(() => this.sheet.sheet()?.exam ?? null);
  protected readonly siblings = computed(() => this.sheet.sheet()?.siblings ?? []);
  protected readonly canPublish = computed(() => this.auth.can('exam:update'));
  protected readonly canEdit = computed(() => this.store.canWrite());

  constructor() {
    // the exam's own fields were saved (maximum, date, title, notes): the sheet follows (rows being edited stay).
    // Runs on a new record only (the sheet is read untracked), so a reload never triggers another one.
    effect(() => {
      const r = this.store.record();
      untracked(() => {
        const e = this.exam();
        if (!r || !e || r.id !== e.id) return;
        const changed = Number(r['maxScore']) !== e.maxScore || r['examDate'] !== e.examDate || r['title'] !== e.title;
        if (changed) void this.sheet.load(e.id);
      });
    });
  }

  async publish() {
    const s = this.sheet.summary();
    const problems = this.sheet.problems().size;
    const lines = [this.i18n.t('marks.exam.publishBody')];
    if (s.empty) lines.push(this.i18n.t('marks.exam.publishEmpty', { n: s.empty }));
    if (problems) lines.push(this.i18n.t('marks.exam.publishProblems', { n: problems }));
    const ok = await this.confirm.ask({
      title: this.i18n.t('marks.exam.publishTitle'), message: lines.join('\n'), confirmText: this.i18n.t('marks.exam.publish'), icon: 'megaphone',
    });
    if (!ok) return;
    await this.run(true, 'marks.exam.publishedToast');
  }

  async unpublish() {
    const ok = await this.confirm.ask({
      title: this.i18n.t('marks.exam.unpublishTitle'), message: this.i18n.t('marks.exam.unpublishBody'),
      confirmText: this.i18n.t('marks.exam.unpublish'), danger: true, icon: 'eye-off',
    });
    if (!ok) return;
    await this.run(false, 'marks.exam.unpublishedToast');
  }

  private async run(publish: boolean, done: string) {
    try {
      await this.sheet.setPublished(publish);
      this.toast.success(this.i18n.t(done));
    } catch (e) {
      if (e instanceof UnsavedRowsError) this.toast.error({ message: this.i18n.t('marks.exam.publishUnsaved', { n: e.count }) });
      else this.toast.error(e);
    }
  }
}
