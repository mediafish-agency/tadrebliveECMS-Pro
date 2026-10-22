import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { LEARN_TID } from '@ecms/shared';
import { initials } from '@ecms/client/portal/portal-format';
import { LearnState } from './learn-state';
import { LEARN_STYLES } from './learn-ui';

/**
 * OWNER: L-W3. /portal/learn — the study scope: one student → straight to their «مقرراتي»; several (a guardian whose
 * center lets guardians study with their children) → a card each; none → why, kindly.
 */
@Component({
  selector: 'ecms-learn-home',
  imports: [RouterLink, TranslocoDirective, TuiIcon],
  template: `
    @if (state.learners().length !== 1) {
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.home">
      <header class="head">
        <h1>{{ t('portal.learn.title') }}</h1>
        <p class="sub">{{ t(state.learners().length ? 'portal.learn.pick' : 'portal.learn.none') }}</p>
      </header>
      @if (state.learners().length) {
        <ul class="cards" role="list">
          @for (l of state.learners(); track l.id) {
            <li>
              <a class="card who" [routerLink]="['/portal/learn/s', l.id]" [attr.data-testid]="TID.learner">
                <span class="avatar" aria-hidden="true">{{ initialsOf(l.name) }}</span>
                <span class="names">
                  <span class="name">{{ l.name }}</span>
                  <span class="meta"><bdi dir="ltr" class="num">{{ l.code }}</bdi>@if (l.grade) { <span aria-hidden="true">·</span><span>{{ l.grade }}</span> }</span>
                </span>
                <tui-icon class="go" icon="@tui.chevron-right" aria-hidden="true" />
              </a>
            </li>
          }
        </ul>
      } @else {
        <div class="card empty">
          <span class="ico" aria-hidden="true"><tui-icon icon="@tui.book-open" /></span>
          <p>{{ t('portal.learn.noneHint') }}</p>
          <a class="link" routerLink="/portal">{{ t('portal.home.title') }}</a>
        </div>
      }
    </section>
    }
  `,
  styles: `
    ${LEARN_STYLES}
    .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
    @media (min-width: 640px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .who { display: flex; align-items: center; gap: 12px; color: inherit; text-decoration: none; min-block-size: 72px; }
    .who:hover { box-shadow: var(--portal-card-shadow-hover, var(--ecms-elevation-2)); }
    .who:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .avatar { display: grid; place-items: center; flex: none; inline-size: 48px; block-size: 48px; border-radius: 50%;
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); font-weight: 700; }
    .names { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font: var(--ecms-font-heading); font-size: 17px; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .meta { display: flex; flex-wrap: wrap; gap: 2px 6px; color: var(--ecms-text-2); font-size: 13px; }
    .go { flex: none; font-size: 20px; color: var(--ecms-text-3); transform: scaleX(var(--tui-inline, 1)); }
    .empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 32px 16px; text-align: center; }
    .empty p { margin: 0; max-inline-size: 44ch; color: var(--ecms-text-2); line-height: 1.7; }
    .ico { display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 18px; background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 26px; } }
    .link { color: var(--ecms-link); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnHomePage {
  protected readonly TID = LEARN_TID;
  protected readonly state = inject(LearnState);
  private readonly router = inject(Router);

  constructor() {
    // one student: their courses at once (the picker would be a step for nothing)
    effect(() => {
      const list = this.state.learners();
      if (list.length === 1) untracked(() => void this.router.navigate(['/portal/learn/s', list[0]!.id], { replaceUrl: true }));
    });
  }

  protected initialsOf(name: string): string {
    return initials(name);
  }
}
