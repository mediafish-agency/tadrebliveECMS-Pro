import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type PosCandidate } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { initials, studentStatusText } from './pos-student';

/**
 * The students a search found when it was not exactly one (siblings sharing a guardian's mobile, a name): big rows with
 * the name, code, grade and the guardian's mobile, the state when not «مستمر»; a tap opens the card (`pick`).
 */
@Component({
  selector: 'ecms-pos-candidates',
  imports: [TuiIcon, TuiLoader, TranslocoDirective, ...I18N_PIPES],
  template: `
    <ng-container *transloco="let t; read: 'pos'">
      <h2>{{ t('candidates.title') }}</h2>
      <div class="list">
        @for (s of list(); track s.id) {
          <button type="button" class="cand" [attr.data-testid]="TID.pos.candidate(s.id)" (click)="pick.emit(s.id)">
            <span class="avatar" aria-hidden="true">{{ initials(s.name) }}</span>
            <span class="text">
              <bdi class="trunc name">{{ s.name }}</bdi>
              <span class="sub">
                <bdi dir="ltr">{{ s.code }}</bdi>
                @if (s.grade) { · {{ s.grade }} }
                @if (s.guardianPhone) { · {{ t('candidates.guardian') }} <bdi dir="ltr">{{ s.guardianPhone | phone }}</bdi> }
              </span>
            </span>
            @if (!s.active || s.status !== 'active') {
              <span class="badge">{{ status(s, t('card.archived')) }}</span>
            }
            @if (opening() === s.id) { <tui-loader size="s" /> } @else { <tui-icon icon="@tui.chevron-right" class="go rtl-flip" /> }
          </button>
        }
      </div>
      @if (more()) { <p class="more">{{ t('candidates.more') }}</p> }
    </ng-container>
  `,
  styles: `
    :host {
      min-block-size: 0; overflow: auto; max-inline-size: 880px; inline-size: 100%; margin-inline: auto;
      display: flex; flex-direction: column; gap: var(--ecms-space-3);
    }
    h2 { margin: 0; font: var(--ecms-font-title); }
    .list { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .cand {
      display: flex; align-items: center; gap: var(--ecms-space-3); min-block-size: 72px; padding: var(--ecms-space-3) var(--ecms-space-4);
      border: 0; border-radius: var(--ecms-radius-l); background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1);
      color: var(--ecms-text); font: inherit; text-align: start; cursor: pointer; transition: box-shadow var(--ecms-dur) var(--ecms-ease);
      &:hover { box-shadow: var(--ecms-elevation-2); }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    }
    .avatar {
      flex: none; display: grid; place-items: center; inline-size: 44px; block-size: 44px; border-radius: 50%;
      background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; font-size: 16px;
    }
    .text { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 600; font-size: 16px; }
    .sub { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .badge { padding: 2px 10px; border-radius: var(--ecms-radius-pill); font: var(--ecms-font-label); background: var(--ecms-muted-bg); color: var(--ecms-muted); }
    .go { flex: none; font-size: 22px; color: var(--ecms-text-3); }
    .more { margin: 0; color: var(--ecms-text-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PosCandidates {
  private readonly i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly initials = initials;
  readonly list = input.required<readonly PosCandidate[]>();
  readonly more = input(false);
  /** the candidate whose card is being fetched */
  readonly opening = input<number | null>(null);
  readonly pick = output<number>();

  protected status(s: PosCandidate, archived: string): string {
    return studentStatusText(this.i18n, s.status, s.active, archived);
  }
}
