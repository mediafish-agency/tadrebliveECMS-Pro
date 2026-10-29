import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, TID, type PortalChild } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LearnState } from '../learn/learn-state';
import { PortalInstall } from '../portal-install';
import { PortalSession } from '../portal-session';
import { PortalProblem } from '../ui/portal-problem';
import { initials } from '@ecms/client/portal/portal-format';
import { PortalHomeStore, type CardFigures } from '@ecms/client/portal/portal-home.store';

/**
 * OWNER: W6 (Phase 4). /portal «الطلاب»: every student this number sees — one guardian sign-in lists every child —, a card
 * each (name, code, grade; the attendance rate and the next session from the student's overview) opening
 * /portal/s/:id. The masked number of the signed-in user («رقم المحمول: 010****5678», the only phone the portal shows),
 * skeleton cards while loading, a kind empty state, and «إضافة إلى الشاشة الرئيسية» where the browser offers it (a small
 * button below the cards: the iPhone steps open on a tap).
 * Phase 9 (L-W3): while the learner area is open, «التعلّم» above the cards for an identity that may study, and an
 * identity that follows nobody (a center-issued student code, a student's own number) goes straight to /portal/learn.
 */
@Component({
  selector: 'ecms-portal-home',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <section class="home enter" *transloco="let t">
      <header class="page-head">
        <div class="titles">
          <h1>{{ t('portal.home.title') }}</h1>
          @if (session.me(); as me) {
            <p class="me">{{ t('portal.home.signedInAs') }} <bdi dir="ltr" class="num">{{ me.phoneMasked }}</bdi></p>
          }
        </div>
      </header>

      @if (learnEntry()) {
        <a class="card learn-entry" routerLink="/portal/learn" [attr.data-testid]="LEARN_TID.entry">
          <span class="learn-ico" aria-hidden="true"><tui-icon icon="@tui.book-open-check" /></span>
          <span class="learn-text"><span class="name">{{ t('portal.learn.title') }}</span><span class="meta">{{ t('portal.learn.entry') }}</span></span>
          <tui-icon class="go" icon="@tui.chevron-right" aria-hidden="true" />
        </a>
      }

      @switch (store.state()) {
        @case ('loading') {
          <div class="cards" aria-busy="true" [attr.aria-label]="t('portal.loading')">
            @for (i of [0, 1]; track i) {
              <div class="card sk-card">
                <div class="who">
                  <span class="sk sk-avatar" [tuiSkeleton]="true"></span>
                  <div class="names"><span class="sk sk-line" [tuiSkeleton]="true">—</span><span class="sk sk-line short" [tuiSkeleton]="true">—</span></div>
                </div>
                <span class="sk sk-block" [tuiSkeleton]="true">—</span>
              </div>
            }
          </div>
        }
        @case ('failed') {
          <ecms-portal-problem [problem]="store.problem()" (retry)="store.load(true)" />
        }
        @default {
          @if (store.children().length) {
            <ul class="cards" role="list" [attr.data-testid]="TID.portal.children">
              @for (c of store.children(); track c.id) {
                @let f = store.figures()[c.id] ?? { state: 'loading' };
                <li>
                  <a class="card child" [routerLink]="['/portal/s', c.id]" [attr.data-testid]="TID.portal.child(c.id)">
                    <div class="who">
                      <span class="avatar" aria-hidden="true">{{ initialsOf(c) }}</span>
                      <div class="names">
                        <h2 class="name">{{ c.name }}</h2>
                        <p class="meta">
                          <bdi dir="ltr" class="code">{{ c.code }}</bdi>
                          @if (c.grade) { <span class="dot" aria-hidden="true">·</span><span>{{ c.grade }}</span> }
                        </p>
                      </div>
                      <tui-icon class="go" icon="@tui.chevron-right" aria-hidden="true" />
                    </div>
                    <dl class="figs">
                      @if (showRate(f)) {
                      <div class="fig">
                        <dt><tui-icon icon="@tui.clipboard-check" />{{ t('portal.overview.attendanceRate') }}</dt>
                        @switch (f.state) {
                          @case ('loading') { <dd><span class="sk sk-fig" [tuiSkeleton]="true">—</span></dd> }
                          @case ('ready') {
                            @if (f.o.attendanceRate !== null) {
                              <dd class="big"><bdi dir="ltr">{{ f.o.attendanceRate | num: 1 : 'percent' }}</bdi></dd>
                              <dd class="small">{{ t('portal.overview.attended', { n: (f.o.attended | num), of: (f.o.marked | num) }) }}</dd>
                            } @else {
                              <dd class="small none">{{ t('portal.overview.noAttendance') }}</dd>
                            }
                          }
                          @default { <dd class="small none">—</dd> }
                        }
                      </div>
                      }
                      @if (showNext(f)) {
                      <div class="fig">
                        <dt><tui-icon icon="@tui.calendar-clock" />{{ t('portal.overview.nextSession') }}</dt>
                        @switch (f.state) {
                          @case ('loading') { <dd><span class="sk sk-fig" [tuiSkeleton]="true">—</span></dd> }
                          @case ('ready') {
                            @if (f.o.nextSession; as n) {
                              <dd class="when">{{ n.date | appDate: 'weekday' }}</dd>
                              <dd class="small"><bdi>{{ n.startTime | appDate: 'time' }}</bdi> · {{ n.group }}</dd>
                            } @else {
                              <dd class="small none">{{ t('portal.overview.noNext') }}</dd>
                            }
                          }
                          @default { <dd class="small none">—</dd> }
                        }
                      </div>
                      }
                    </dl>
                  </a>
                </li>
              }
            </ul>
          } @else {
            <div class="empty">
              <span class="empty-ico" aria-hidden="true"><tui-icon icon="@tui.users" /></span>
              <h2>{{ t('portal.home.empty') }}</h2>
              <p>{{ t('portal.home.emptyHint') }}</p>
            </div>
          }
        }
      }
    <!-- «إضافة إلى الشاشة الرئيسية»: one small button below the cards (an offer that arrives late moves nothing above it
         and is never the page's largest paint); the iPhone steps open on a tap -->
      @if (install.hint(); as hint) {
        <div class="install" [attr.data-testid]="TID.portal.installHint" [attr.data-kind]="hint">
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.square-plus"
                  (click)="hint === 'prompt' ? install.install() : iosHelp.set(!iosHelp())" [attr.aria-expanded]="hint === 'ios' ? iosHelp() : null">
            {{ t('portal.install.title') }}</button>
          <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.x" (click)="install.dismiss()">{{ t('portal.install.dismiss') }}</button>
        </div>
      }
      @if (install.hint() === 'ios' && iosHelp()) {
        <p class="ios-help" role="status"><tui-icon icon="@tui.share" />{{ t('portal.install.ios') }}</p>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .page-head { margin-block-end: 16px; }
    h1 { margin: 0; font: var(--ecms-font-title); }
    .me { margin: 4px 0 0; color: var(--ecms-text-2); font-size: 13px; }
    .num { font-variant-numeric: tabular-nums; }

    .learn-entry { flex-direction: row; align-items: center; gap: 12px; margin-block-end: 12px; color: inherit; text-decoration: none; block-size: auto; }
    .learn-entry:hover { box-shadow: var(--portal-card-shadow-hover, var(--ecms-elevation-2)); }
    .learn-entry:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .learn-ico { display: grid; place-items: center; flex: none; inline-size: 48px; block-size: 48px; border-radius: var(--ecms-radius-m);
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); tui-icon { font-size: 24px; } }
    .learn-text { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .learn-text .meta { white-space: normal; }
    .install { display: flex; justify-content: center; align-items: center; gap: 2px; margin-block-start: 16px; }
    .ios-help { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0 0; padding: 10px 12px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1)); font-size: 13px; line-height: 1.7;
      tui-icon { flex: none; font-size: 18px; margin-block-start: 2px; color: var(--portal-primary-text, var(--ecms-text)); } }

    .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
    @media (min-width: 640px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; } }
    .card { display: flex; flex-direction: column; gap: 14px; box-sizing: border-box; block-size: 100%; padding: 16px; background: var(--ecms-surface);
      border-radius: var(--portal-card-radius, var(--ecms-radius-l)); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1)); }
    .child { color: inherit; text-decoration: none; transition: box-shadow var(--ecms-dur) var(--ecms-ease), transform var(--ecms-dur) var(--ecms-ease); }
    .child:hover { box-shadow: var(--portal-card-shadow-hover, var(--ecms-elevation-2)); }
    .child:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .who { display: flex; align-items: center; gap: 12px; min-inline-size: 0; }
    .avatar { display: grid; place-items: center; flex: none; inline-size: 48px; block-size: 48px; border-radius: 50%;
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); font-weight: 700; font-size: 17px; }
    .names { flex: 1 1 auto; min-inline-size: 0; }
    .name { margin: 0; font: var(--ecms-font-heading); font-size: 17px; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; margin: 2px 0 0; color: var(--ecms-text-2); font-size: 13px; }
    .code { font-variant-numeric: tabular-nums; }
    .go { flex: none; font-size: 20px; color: var(--ecms-text-3); transform: scaleX(var(--tui-inline, 1)); }
    .figs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; }
    .fig { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; padding: 10px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    dt { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ecms-text-2); tui-icon { font-size: 14px; } }
    dd { margin: 0; min-inline-size: 0; }
    .big { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .when { font-weight: 600; font-size: 14px; }
    .small { font-size: 12px; color: var(--ecms-text-2); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .none { color: var(--ecms-text-3); white-space: normal; }

    .sk-card .names { display: flex; flex-direction: column; gap: 8px; }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-avatar { inline-size: 48px; block-size: 48px; border-radius: 50%; }
    .sk-line { block-size: 18px; inline-size: 60%; }
    .sk-line.short { inline-size: 35%; }
    .sk-block { block-size: 88px; }
    .sk-fig { block-size: 24px; inline-size: 70%; }

    .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 32px 16px; text-align: center; background: var(--ecms-surface);
      border-radius: var(--portal-card-radius, var(--ecms-radius-l)); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1));
      h2 { margin: 6px 0 0; font: var(--ecms-font-heading); } p { margin: 0; color: var(--ecms-text-2); } }
    .empty-ico { display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 18px; background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 26px; } }
    @media (prefers-reduced-motion: reduce) { .child { transition: none; } }
  `,
  providers: [PortalHomeStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalHomePage {
  protected readonly TID = TID;
  protected readonly LEARN_TID = LEARN_TID;
  protected readonly session = inject(PortalSession);
  protected readonly install = inject(PortalInstall);
  protected readonly store = inject(PortalHomeStore);
  private readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly learn = inject(LearnState);
  private readonly learningOpen = inject(AppContext).learning()?.app === true;
  /** «التعلّم» for an identity that may study (LearnMe.learners) */
  protected readonly learnEntry = computed(() => this.learningOpen && this.learn.learners().length > 0);
  /** the iPhone steps «مشاركة» → «إضافة إلى الشاشة الرئيسية», opened from the button */
  protected readonly iosHelp = signal(false);

  constructor() {
    // names and grades come in the reader's language: a language switch reads them again
    effect(() => {
      this.i18n.lang();
      untracked(() => {
        // nobody to follow (a code, a student's own number) and the learner area open: «التعلّم» is this identity's home
        if (this.learningOpen && this.session.me()?.studentCount === 0) {
          void this.router.navigateByUrl('/portal/learn', { replaceUrl: true });
          return;
        }
        void this.store.load();
        if (this.learningOpen) void this.learn.load();
      });
    });
  }

  /** A7 leaves the rate / the next session out when the center switched that section off */
  protected showRate(f: CardFigures): boolean {
    return f.state !== 'ready' || (f.o.attendanceRate !== undefined && f.o.sections?.attendance !== false);
  }

  protected showNext(f: CardFigures): boolean {
    return f.state !== 'ready' || (f.o.nextSession !== undefined && f.o.sections?.schedule !== false);
  }

  protected initialsOf(c: PortalChild): string {
    return initials(c.name);
  }
}
