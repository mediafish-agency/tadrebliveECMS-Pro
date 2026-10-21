import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { LEARN_LOCK_MESSAGES } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PortalProblem } from '../ui/portal-problem';
import type { LearnProblem, LessonLock } from './learn-errors';

/**
 * OWNER: L-W3. What the learner pages share: their card / list styles (the portal's look: `--portal-*` tokens), a way
 * back, and a failed load said kindly (the portal's problems, or «غير متاح لك» / «لم يُتح بعد» / «لم يعد متاحًا»).
 */
export const LEARN_STYLES = `
  :host { display: block; }
  .page { display: flex; flex-direction: column; gap: 16px; }
  .card { background: var(--ecms-surface); border-radius: var(--portal-card-radius, var(--ecms-radius-l));
    box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1)); padding: 16px; box-sizing: border-box; min-inline-size: 0; }
  .head h1 { margin: 0; font: var(--ecms-font-title); overflow-wrap: anywhere; }
  .head .sub { margin: 4px 0 0; color: var(--ecms-text-2); }
  h2.section { margin: 8px 0 0; font: var(--ecms-font-heading); }
  .muted { color: var(--ecms-text-2); }
  .small { font-size: 13px; }
  .num { font-variant-numeric: tabular-nums; }
  .note { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px; border-radius: var(--ecms-radius-m); font-size: 14px; line-height: 1.6;
    tui-icon { flex: none; font-size: 18px; margin-block-start: 1px; } }
  .note.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
  .note.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
  .note.info { background: var(--ecms-info-bg); color: var(--ecms-info); }
  .note.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
  .pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; line-height: 20px;
    white-space: nowrap; background: var(--ecms-surface-2); color: var(--ecms-text-2); tui-icon { font-size: 14px; } }
  .pill.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
  .pill.info { background: var(--ecms-info-bg); color: var(--ecms-info); }
  .pill.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .wide { inline-size: 100%; }
  .sk { display: block; border-radius: var(--ecms-radius-s); }
  .sk-title { block-size: 28px; inline-size: 60%; }
  .sk-card { block-size: 96px; border-radius: var(--portal-card-radius, var(--ecms-radius-l)); }
  @media (min-width: 600px) { .card { padding: 20px; } }
`;

/** «رجوع» to the page above (an icon that follows the reading direction, and its words). */
@Component({
  selector: 'ecms-learn-back',
  imports: [RouterLink, TuiIcon],
  template: `
    <a class="back" [routerLink]="link()" [queryParams]="query()"><tui-icon icon="@tui.chevron-left" aria-hidden="true" /><span>{{ label() }}</span></a>
  `,
  styles: `
    :host { display: block; }
    .back { display: inline-flex; align-items: center; gap: 4px; min-block-size: 44px; padding-inline-end: 8px; color: var(--ecms-text-2);
      text-decoration: none; font-size: 14px; max-inline-size: 100%; }
    .back span { overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .back:hover { color: var(--ecms-text); }
    .back:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: var(--ecms-radius-s); }
    tui-icon { flex: none; font-size: 18px; transform: scaleX(var(--tui-inline, 1)); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnBack {
  readonly link = input.required<string | readonly (string | number)[]>();
  readonly query = input<Record<string, string | number> | null>(null);
  readonly label = input.required<string>();
}

/** A day in words («٢٥ أكتوبر ٢٠٢٦»), in Cairo; a date-only value is that day. */
export function longDate(i18n: I18nService, iso: string): string {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  if (isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(i18n.locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(d);
}

/** The words of a lesson lock («يُتاح هذا الدرس في …», «أكمل الدرس السابق أولًا», …). */
export function lockText(i18n: I18nService, lock: Pick<LessonLock, 'lock' | 'opensAt'>): string {
  if (lock.lock === 'date' && lock.opensAt) return i18n.l(LEARN_LOCK_MESSAGES.date).replace('{{date}}', longDate(i18n, lock.opensAt));
  if (lock.lock === 'sequential') return i18n.l(LEARN_LOCK_MESSAGES.sequential);
  if (lock.lock === 'session') return i18n.t('portal.learn.lock.session');
  if (lock.lock === 'views') return i18n.t('portal.learn.lock.views');
  return i18n.t('portal.learn.lock.later');
}

const PROBLEM_ICONS: Partial<Record<LearnProblem, string>> = { gone: '@tui.search-x', no_access: '@tui.lock', locked: '@tui.calendar-clock', notice: '@tui.shield-check' };

/** A failed load of a learner page. */
@Component({
  selector: 'ecms-learn-problem',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiIcon, PortalProblem, ...I18N_PIPES],
  template: `
    @if (portal(); as p) {
      <div class="card"><ecms-portal-problem [problem]="p" (retry)="retry.emit()" /></div>
    } @else {
      <section class="card problem" role="alert" *transloco="let t" [attr.data-problem]="problem()">
        <span class="ico" aria-hidden="true"><tui-icon [icon]="icon()" /></span>
        <h2>{{ t('portal.learn.problem.' + problem() + '.title') }}</h2>
        <p>{{ message() || t('portal.learn.problem.' + problem() + '.hint') }}</p>
        @if (back(); as b) {
          <a tuiButton appearance="secondary" size="m" [routerLink]="b">{{ backLabel() || t('portal.learn.myCourses') }}</a>
        }
      </section>
    }
  `,
  styles: `
    ${LEARN_STYLES}
    .problem { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 16px; text-align: center; }
    .ico { display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 18px; background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 26px; } }
    h2 { margin: 4px 0 0; font: var(--ecms-font-heading); }
    p { margin: 0 0 8px; max-inline-size: 46ch; color: var(--ecms-text-2); line-height: 1.7; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnProblemView {
  readonly problem = input.required<LearnProblem>();
  /** a more precise sentence (a lock's opening date) */
  readonly message = input<string | null>(null);
  readonly back = input<string | readonly (string | number)[] | null>(null);
  readonly backLabel = input<string | null>(null);
  readonly retry = output<void>();

  protected readonly portal = computed(() => {
    const p = this.problem();
    return p === 'offline' || p === 'not_found' || p === 'section_off' || p === 'error' ? p : null;
  });
  protected readonly icon = computed(() => PROBLEM_ICONS[this.problem()] ?? '@tui.circle-alert');
}
