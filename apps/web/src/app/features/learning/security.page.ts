import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import {
  LRN_SECURITY_EVENT_KINDS, LRN_SECURITY_EVENT_LABELS, LRN_TID, type LrnPlaySessionRow, type LrnSecurityEventKind, type LrnSecurityEventRow,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, DeviceLabelPipe } from '../../core/i18n/pipes';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { LearningApi } from './learning-api';
import { LEARNING_SCOPE } from './learning.scope';
import { LRN_FORM_STYLES } from './ui/lrn-styles';
import { VideoApi } from './video-api';
import { normalizeWmCode } from './video-model';

/**
 * OWNER: video-core (Phase 9b; docs/PHASE9-LMS-PLAN.md §9.1 «تنبيهات الحماية», §6.3–§6.5). learning:manage. The
 * protection events of the center (taken over many times a day, unusual key speed, the watermark hidden, an extra
 * device refused, developer tools, the daily limit, a suspected download) with the 30 days' counts as filters, and THE
 * SEARCH BY THE SESSION CODE a leaked recording shows («ابحث برمز الجلسة الظاهر في الفيديو المسرّب»): the session's
 * student, lesson, device and times — «إيقاف الجلسة» while it is live, «إعادة ضبط الأجهزة» for its student.
 */
@Component({
  selector: 'ecms-learning-security-page',
  imports: [FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, AppDatePipe, DeviceLabelPipe],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .chip { display: inline-flex; align-items: center; gap: 6px; min-block-size: 36px; padding-inline: 12px; border-radius: var(--ecms-radius-pill);
      border: 1px solid var(--ecms-border); background: var(--ecms-surface); color: var(--ecms-text); font: var(--ecms-font-label); cursor: pointer; }
    .chip[aria-pressed='true'] { border-color: var(--ecms-ink); background: var(--ecms-surface-2); }
    .chip .n { font-variant-numeric: tabular-nums; color: var(--ecms-text-2); }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    li.card { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); align-items: center; }
    .what { flex: 1 1 240px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .what .k { font-weight: 500; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .code { font-family: var(--ecms-font-mono, monospace); letter-spacing: 0.08em; }
    .search { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: flex-end; }
    .search tui-textfield { flex: 1 1 220px; max-inline-size: 320px; }
    .live { color: var(--ecms-ok); font: var(--ecms-font-label); }
  `],
  template: `
    <section class="card stack" [attr.data-testid]="TID.security.search">
      <h2 class="lrn-title">{{ 'learning.security.searchTitle' | transloco }}</h2>
      <p class="hint">{{ 'learning.security.searchHint' | transloco }}</p>
      <form class="search" (submit)="$event.preventDefault(); search()">
        <tui-textfield>
          <label tuiLabel for="lrn-wm-code">{{ 'learning.security.code' | transloco }}</label>
          <input tuiInput id="lrn-wm-code" dir="ltr" autocomplete="off" spellcheck="false" [ngModel]="code()" (ngModelChange)="code.set(normalize($event))" name="code"
                 [attr.data-testid]="TID.security.code" />
        </tui-textfield>
        <button tuiButton type="submit" size="m" appearance="secondary" iconStart="@tui.search" [disabled]="code().length < 4">{{ 'learning.security.find' | transloco }}</button>
      </form>
      @if (sessions(); as list) {
        @if (!list.length) {
          <p class="hint" role="status">{{ 'learning.security.noSession' | transloco }}</p>
        } @else {
          <ul [attr.aria-label]="'learning.security.sessions' | transloco">
            @for (s of list; track s.id) {
              <li class="card" [attr.data-testid]="TID.security.session">
                <span class="what">
                  <span class="k">
                    @if (s.student; as st) { <a [routerLink]="['/m/student', st.id]">{{ st.name }}</a> <bdi dir="ltr" class="meta">{{ st.code }}</bdi> }
                    @else { {{ 'learning.security.staffPreview' | transloco: { name: s.staff ?? '' } }} }
                  </span>
                  <span class="meta">@if (s.lesson) { {{ i18n.l(s.lesson.title) }} · }<bdi dir="ltr" class="code">{{ s.wmCode }}</bdi> · {{ s.startedAt | appDate: 'datetime' }}
                    @if (s.device) { · {{ s.device.label | deviceLabel }} }</span>
                  <span class="meta">{{ 'learning.security.groups' | transloco: { n: s.keyGroupsFetched } }}
                    @if (s.endReason) { · {{ 'learning.security.end.' + s.endReason | transloco }} }</span>
                </span>
                @if (s.live) { <span class="live">{{ 'learning.security.live' | transloco }}</span> }
                <span class="acts">
                  @if (s.live) {
                    <button tuiButton type="button" size="s" appearance="secondary-destructive" iconStart="@tui.circle-stop" (click)="revoke(s)" [attr.data-testid]="TID.security.revoke">{{ 'learning.security.revoke' | transloco }}</button>
                  }
                  @if (s.student; as st) {
                    <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.smartphone" (click)="resetDevices(st.id, st.name)">{{ 'learning.security.resetDevices' | transloco }}</button>
                  }
                </span>
              </li>
            }
          </ul>
        }
      }
    </section>

    <section class="card stack" [attr.data-testid]="TID.security.events">
      <h2 class="lrn-title">{{ 'learning.security.eventsTitle' | transloco }}</h2>
      <div class="chips" role="group" [attr.aria-label]="'learning.security.filter' | transloco">
        <button type="button" class="chip" [attr.aria-pressed]="kind() === null" (click)="kind.set(null)">{{ 'learning.security.all' | transloco }}</button>
        @for (k of kinds; track k) {
          <button type="button" class="chip" [attr.aria-pressed]="kind() === k" (click)="kind.set(k)">{{ i18n.l(labels[k]) }}<span class="n">{{ counts()[k] ?? 0 }}</span></button>
        }
      </div>
      @if (events() === null) {
        <tui-loader size="m" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (!events()!.length) {
        <p class="hint">{{ 'learning.security.empty' | transloco }}</p>
      } @else {
        <ul>
          @for (e of events(); track e.id) {
            <li class="card" [attr.data-testid]="TID.security.event">
              <tui-icon icon="@tui.shield-alert" aria-hidden="true" />
              <span class="what">
                <span class="k">{{ label(e.kind) }}</span>
                <span class="meta">
                  @if (e.student; as st) { <a [routerLink]="['/m/student', st.id]">{{ st.name }}</a> · <bdi dir="ltr">{{ st.code }}</bdi> · }
                  @if (e.wmCode) { <bdi dir="ltr" class="code">{{ e.wmCode }}</bdi> · }
                  {{ e.at | appDate: 'datetime' }}
                </span>
              </span>
              @if (e.wmCode) {
                <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.search" (click)="code.set(e.wmCode!); search()">{{ 'learning.security.openSession' | transloco }}</button>
              }
            </li>
          }
        </ul>
        @if (next() !== null) {
          <div><button tuiButton type="button" size="m" appearance="secondary" (click)="more()">{{ 'learning.media.more' | transloco }}</button></div>
        }
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningSecurityPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly video = inject(VideoApi);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  protected readonly kinds = LRN_SECURITY_EVENT_KINDS.filter((k) => k !== 'capture_detected' && k !== 'screenshot');
  protected readonly labels = LRN_SECURITY_EVENT_LABELS;
  protected readonly normalize = normalizeWmCode;
  protected readonly kind = signal<LrnSecurityEventKind | null>(null);
  protected readonly events = signal<LrnSecurityEventRow[] | null>(null);
  protected readonly counts = signal<Partial<Record<LrnSecurityEventKind, number>>>({});
  protected readonly next = signal<number | null>(null);
  protected readonly code = signal('');
  protected readonly sessions = signal<LrnPlaySessionRow[] | null>(null);
  protected readonly total = computed(() => Object.values(this.counts()).reduce((a, b) => a + (b ?? 0), 0));

  constructor() {
    effect(() => {
      const k = this.kind();
      untracked(() => void this.fetch(k, null));
    });
  }

  protected label(kind: string): string {
    return this.i18n.l(LRN_SECURITY_EVENT_LABELS[kind as LrnSecurityEventKind] ?? { ar: kind, en: kind });
  }

  private async fetch(kind: LrnSecurityEventKind | null, before: number | null): Promise<void> {
    try {
      const r = await this.video.events({ kind, before });
      this.events.set(before === null ? r.rows : [...(this.events() ?? []), ...r.rows]);
      this.next.set(r.next);
      if (kind === null && before === null) this.counts.set(r.counts);
    } catch (e) {
      this.events.set(this.events() ?? []);
      this.toast.error(e);
    }
  }

  protected more(): void {
    void this.fetch(this.kind(), this.next());
  }

  protected async search(): Promise<void> {
    const code = this.code();
    if (code.length < 4) return;
    try {
      this.sessions.set((await this.video.sessions({ wmCode: code })).rows);
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async revoke(s: LrnPlaySessionRow): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.security.revokeTitle'), message: this.i18n.t('learning.security.revokeMessage'), danger: true, icon: 'circle-stop' }))) return;
    try {
      await this.video.revoke(s.id);
      this.sessions.update((list) => (list ?? []).map((x) => (x.id === s.id ? { ...x, live: false, endReason: 'revoked' } : x)));
      this.toast.success(this.i18n.t('learning.security.revoked'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async resetDevices(studentId: number, name: string): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.security.resetTitle'), message: name, danger: true, icon: 'smartphone' }))) return;
    try {
      await this.api.resetDevices(studentId);
      this.toast.success(this.i18n.t('learning.security.resetDone'));
    } catch (e) {
      this.toast.error(e);
    }
  }
}
