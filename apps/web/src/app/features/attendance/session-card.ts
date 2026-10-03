import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import type { SessionCard } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { PHASE_ICON, type SessionPhase } from './session-phase';

/** One session tile (attendance day page): group, subject, teacher, time, room, phase and present/enrolled progress. */
@Component({
  selector: 'ecms-session-card',
  imports: [RouterLink, MatIconModule, TranslocoDirective, ...I18N_PIPES],
  template: `
    <a class="card" [routerLink]="['/attendance', session().id]" [attr.data-testid]="testid()"
       [class]="'phase-' + phase()" [style.--accent]="session().color || null" *transloco="let t">
      <div class="top">
        <span class="phase">
          <mat-icon>{{ phaseIcon() }}</mat-icon>{{ t('attendance.phase.' + phase()) }}
        </span>
        <span class="time num"><bdi>{{ session().startTime | appDate: 'time' }} – {{ session().endTime | appDate: 'time' }}</bdi></span>
      </div>
      <h3 class="group">{{ session().groupName }}</h3>
      <div class="meta">
        @if (session().subject) { <span><mat-icon>menu_book</mat-icon>{{ session().subject }}</span> }
        @if (session().teacher) { <span><mat-icon>person</mat-icon>{{ session().teacher }}</span> }
        @if (session().room) { <span><mat-icon>meeting_room</mat-icon>{{ session().room }}</span> }
      </div>
      <div class="progress" role="progressbar" [attr.aria-valuenow]="session().present" aria-valuemin="0" [attr.aria-valuemax]="session().enrolled">
        <div class="bar"><span [style.inline-size.%]="percent()"></span></div>
        <span class="count num">{{ t('attendance.day.progress', { present: session().present, enrolled: session().enrolled }) }}</span>
      </div>
    </a>
  `,
  styles: `
    :host { display: block; }
    .card {
      --accent: var(--mat-sys-primary);
      display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; block-size: 100%; box-sizing: border-box;
      border-radius: 16px; border: 1px solid var(--mat-sys-outline-variant); border-inline-start: 6px solid var(--accent);
      background: var(--mat-sys-surface); color: inherit; text-decoration: none; transition: box-shadow .15s, transform .15s;
    }
    .card:hover, .card:focus-visible { box-shadow: 0 4px 14px rgb(0 0 0 / 10%); transform: translateY(-1px); outline: none; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .phase { display: inline-flex; align-items: center; gap: 4px; font-size: .8rem; font-weight: 600; padding: 2px 10px; border-radius: 999px;
      background: var(--mat-sys-surface-container-high); }
    .phase mat-icon { font-size: 16px; inline-size: 16px; block-size: 16px; }
    .phase-live .phase { background: color-mix(in srgb, #2e7d32 16%, transparent); color: #1b5e20; }
    .phase-live .phase mat-icon { animation: pulse 1.4s infinite; }
    .phase-done .phase { color: var(--mat-sys-on-surface-variant); }
    .phase-cancelled { opacity: .6; }
    .phase-cancelled .group { text-decoration: line-through; }
    .time { font-weight: 600; }
    .group { margin: 0; font-size: 1.05rem; }
    .meta { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--mat-sys-on-surface-variant); font-size: .85rem; }
    .meta span { display: inline-flex; align-items: center; gap: 4px; }
    .meta mat-icon { font-size: 16px; inline-size: 16px; block-size: 16px; }
    .progress { display: flex; align-items: center; gap: 10px; margin-block-start: auto; padding-block-start: 6px; }
    .bar { flex: 1; block-size: 8px; border-radius: 999px; background: var(--mat-sys-surface-container-highest); overflow: hidden; }
    .bar span { display: block; block-size: 100%; background: #2e7d32; border-radius: inherit; }
    .count { font-size: .8rem; white-space: nowrap; }
    @keyframes pulse { 50% { opacity: .35; } }
    @media (prefers-reduced-motion: reduce) { .card, .phase-live .phase mat-icon { transition: none; animation: none; } }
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
