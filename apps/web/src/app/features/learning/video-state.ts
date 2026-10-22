import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { LRN_MEDIA_FAILURE_LABELS, type LrnMediaDto } from '@ecms/shared';
import { videoStateView } from './video-model';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/**
 * OWNER: video-core (Phase 9b). A video's processing state in one block (docs/PHASE9-LMS-PLAN.md §5.10, §9.1): waiting
 * (and why: the month's processing budget, the center's queue cap, protected video off), in the queue (its place and the
 * ETA «الوقت المتوقع لانتهاء المعالجة»), the stage of the worker with its progress, the failure's reason, ready.
 */
@Component({
  selector: 'ecms-lrn-video-state',
  imports: [TranslocoPipe, TuiIcon, TuiProgress],
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .line tui-icon { font-size: 16px; }
    .warn { color: var(--ecms-warn); }
    .bad { color: var(--ecms-bad); }
    .good { color: var(--ecms-ok); }
    progress { inline-size: min(100%, 320px); }
  `,
  template: `
    @let v = view();
    <span class="line" [class]="v.tone" role="status" data-testid="lrn-video-state">
      <tui-icon [icon]="v.tone === 'bad' ? '@tui.circle-alert' : v.tone === 'good' ? '@tui.circle-check' : v.tone === 'warn' ? '@tui.triangle-alert' : '@tui.loader'" aria-hidden="true" />
      <span>{{ 'learning.' + v.key | transloco: v.params }}</span>
      @if (v.percent !== null) { <bdi dir="ltr">{{ v.percent }}%</bdi> }
    </span>
    @if (v.percent !== null) {
      <progress tuiProgressBar size="s" max="100" [value]="v.percent" [attr.aria-label]="'learning.' + v.key | transloco"></progress>
    }
    @if (v.place !== null) { <span>{{ 'learning.video.place' | transloco: { n: v.place } }}</span> }
    @if (v.eta; as e) { <span data-testid="lrn-video-eta">{{ 'learning.' + e.key | transloco: { n: e.n } }}</span> }
    @if (media().status === 'failed' && media().failure) { <span class="bad">{{ i18n.l(failure()) }}</span> }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnVideoState {
  protected readonly i18n = inject(I18nService);
  readonly media = input.required<LrnMediaDto>();
  protected readonly view = computed(() => videoStateView(this.media()));
  protected readonly failure = computed(() => LRN_MEDIA_FAILURE_LABELS[this.media().failure!] ?? { ar: '', en: '' });
}
