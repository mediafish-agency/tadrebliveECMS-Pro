import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiIcon } from '@taiga-ui/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { SessionCard } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { PHASE_ICON, type SessionPhase } from './session-phase';

/** One session tile (attendance day page): group, subject, teacher, time, room, phase and present/enrolled progress. */
@Component({
  selector: 'ecms-session-card',
  imports: [RouterLink, TuiIcon, TranslocoDirective, ...I18N_PIPES],
  template: `
    <a class="card nudge-chevron" [routerLink]="['/attendance', session().id]" [attr.data-testid]="testid()"
       [class]="'phase-' + phase()" [style.--group]="session().color || null" *transloco="let t">
      <div class="top">
        <span class="phase">
          <tui-icon [icon]="'@font.' + phaseIcon()" />{{ t('attendance.phase.' + phase()) }}
        </span>
        <span class="time num"><bdi>{{ session().startTime | appDate: 'time' }} – {{ session().endTime | appDate: 'time' }}</bdi></span>
      </div>
      <h3 class="group"><bdi class="trunc">{{ session().groupName }}</bdi></h3>
      <div class="meta">
        @if (session().subject) { <span><tui-icon icon="@font.menu_book" />{{ session().subject }}</span> }
        @if (session().teacher) { <span><tui-icon icon="@font.person" />{{ session().teacher }}</span> }
        @if (session().room) { <span><tui-icon icon="@font.meeting_room" />{{ session().room }}</span> }
      </div>
      <div class="foot">
        <div class="progress" role="progressbar" [attr.aria-valuenow]="session().present" aria-valuemin="0" [attr.aria-valuemax]="session().enrolled"
             [attr.aria-label]="t('attendance.day.progress', { present: session().present, enrolled: session().enrolled })">
          <span class="bar"><span [style.inline-size.%]="percent()"></span></span>
          <span class="count num">{{ t('attendance.day.progress', { present: (session().present | num), enrolled: (session().enrolled | num) }) }}</span>
        </div>
        <span class="go" aria-hidden="true"><span class="chevron"></span></span>
      </div>
    </a>
  `,
  styles: `
    :host { display: block; }
    .card {
      --group: var(--ecms-ink);
      position: relative; display: flex; flex-direction: column; gap: var(--ecms-space-2); block-size: 100%;
      padding: var(--ecms-space-4) var(--ecms-space-5); padding-inline-start: calc(var(--ecms-space-5) + 2px);
      border-radius: var(--ecms-radius-l); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      color: inherit; text-decoration: none; overflow: hidden;
      transition: box-shadow var(--ecms-dur) var(--ecms-ease), border-color var(--ecms-dur) var(--ecms-ease);
    }
    .card::before { content: ''; position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: 4px; background: var(--group); }
    .card:hover { box-shadow: var(--ecms-elevation-2); border-color: var(--ecms-border-strong); }
    .card:focus-visible { outline: 2px solid var(--ecms-signal); outline-offset: 2px; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: var(--ecms-space-2); }
    .phase {
      display: inline-flex; align-items: center; gap: 4px; padding: 0 10px 0 8px; border-radius: var(--ecms-radius-pill);
      font-size: 12px; font-weight: 600; line-height: 24px; background: var(--ecms-muted-bg); color: var(--ecms-muted);
      tui-icon { font-size: 16px; }
    }
    .phase-upcoming .phase { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .phase-live .phase { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .phase-live .phase tui-icon { animation: pulse 1.4s ease-in-out infinite; }
    .phase-cancelled .phase { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .phase-done .group, .phase-done .time { color: var(--ecms-text-2); }
    .phase-cancelled .group { text-decoration: line-through; color: var(--ecms-text-2); }
    .time { font-weight: 600; font-size: 13px; white-space: nowrap; }
    /* the group name is a <bdi class="trunc">: start-aligned with the card in both languages, cut at its own logical end */
    .group { margin: 0; font: var(--tui-typography-heading-h6); font-weight: 600; min-inline-size: 0; }
    .meta { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-4); color: var(--ecms-text-2); font-size: 13px; }
    .meta span { display: inline-flex; align-items: center; gap: 4px; min-inline-size: 0; }
    .meta tui-icon { font-size: 16px; color: var(--ecms-text-3); }
    .foot { display: flex; align-items: center; gap: var(--ecms-space-3); margin-block-start: auto; padding-block-start: var(--ecms-space-2); }
    .progress { flex: 1; display: flex; align-items: center; gap: var(--ecms-space-3); min-inline-size: 0; }
    .bar { flex: 1; block-size: 6px; border-radius: var(--ecms-radius-pill); background: var(--ecms-surface-3); overflow: hidden; }
    .bar span { display: block; block-size: 100%; background: var(--ecms-ok); border-radius: inherit; }
    .count { font-size: 12px; color: var(--ecms-text-2); white-space: nowrap; }
    .go { color: var(--ecms-text-3); font-size: 14px; display: inline-flex; }
    .card:hover .go { color: var(--ecms-signal); }
    @keyframes pulse { 50% { opacity: .35; } }
    @media (prefers-reduced-motion: reduce) { .card { transition: none; } .phase-live .phase tui-icon { animation: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionCardView {
  readonly session = input.required<SessionCard>();
  readonly phase = input.required<SessionPhase>();
  readonly testid = input<string | null>(null);

  protected readonly phaseIcon = computed(() => PHASE_ICON[this.phase()]);
  protected readonly percent = computed(() => {
    const s = this.session();
    return s.enrolled ? Math.min(100, Math.round((s.present / s.enrolled) * 100)) : 0;
  });
}
