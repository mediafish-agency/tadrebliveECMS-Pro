import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { ImportStore } from './import-store';

/** Step 4 — Done: created / updated / skipped / failed and the way back to the list. */
@Component({
  selector: 'ecms-import-step-done',
  imports: [RouterLink, TuiButton, TuiButtonLoading, TuiIcon, TranslocoDirective, ...I18N_PIPES],
  template: `
    @if (store.result(); as r) {
      <div class="wrap" *transloco="let t" [attr.data-testid]="TID.import.done">
        <span class="hero" [class.partial]="r.failed > 0" aria-hidden="true">
          <tui-icon [icon]="r.failed ? '@tui.list-check' : '@tui.circle-check-big'" />
        </span>
        <h2>{{ r.failed ? t('import.done.partial') : t('import.done.title') }}</h2>
        <p class="file">{{ store.upload()?.fileName }}</p>

        <dl class="stats stagger">
          <div class="stat ok"><dt>{{ t('import.done.created') }}</dt><dd class="num" [attr.data-testid]="TID.import.createdCount">{{ r.created | num }}</dd></div>
          <div class="stat"><dt>{{ t('import.done.updated') }}</dt><dd class="num">{{ r.updated | num }}</dd></div>
          <div class="stat"><dt>{{ t('import.done.skipped') }}</dt><dd class="num">{{ r.skipped | num }}</dd></div>
          <div class="stat" [class.signal]="r.failed > 0"><dt>{{ t('import.done.failed') }}</dt><dd class="num">{{ r.failed | num }}</dd></div>
        </dl>

        <div class="actions">
          @if (r.failed > 0) {
            <button tuiButton appearance="secondary" type="button" iconStart="@tui.download" [loading]="store.busy() === 'download'"
                    (click)="store.downloadErrors()">{{ t('import.review.downloadErrors') }}</button>
          }
          <button tuiButton appearance="secondary" type="button" iconStart="@tui.file-up" (click)="store.reset()">{{ t('import.done.another') }}</button>
          <a tuiButton appearance="accent" iconStart="@tui.list" [routerLink]="['/m', store.model()]">{{ t('import.done.backToList') }}</a>
        </div>
      </div>
    }
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-3); padding-block: var(--ecms-space-5); text-align: center; }
    .hero {
      display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 50%;
      tui-icon { font-size: 56px; }
      background: var(--ecms-ok-bg); color: var(--ecms-ok);
      &.partial { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    }
    h2 { margin: 0; font: var(--tui-typography-heading-h5); font-weight: 600; }
    .file { margin: 0; color: var(--ecms-text-2); overflow-wrap: anywhere; }
    .stats {
      display: grid; grid-template-columns: repeat(4, minmax(0, 132px)); justify-content: center; gap: var(--ecms-space-3);
      margin: var(--ecms-space-2) 0; inline-size: 100%;
    }
    .stat {
      position: relative; overflow: hidden; padding: var(--ecms-space-3) var(--ecms-space-4); text-align: start;
      border-radius: var(--ecms-radius-l); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      &::after {
        content: ''; position: absolute; inset-inline-start: var(--ecms-space-4); inset-block-end: 0; inline-size: 28px; block-size: 3px;
        background: var(--ecms-ink); border-radius: 3px 3px 0 0;
      }
      dt { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
      dd { margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
      &.ok dd { color: var(--ecms-ok); }
      &.ok::after { background: var(--ecms-ok); }
      &.signal dd { color: var(--ecms-signal); }
      &.signal::after { background: var(--ecms-signal); }
    }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .actions { flex-direction: column; align-items: stretch; inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepDone {
  protected store = inject(ImportStore);
  protected readonly TID = TID;
}
