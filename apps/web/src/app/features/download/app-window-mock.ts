import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Decorative hero art for /download: the ECMS Pro desktop window (charcoal sidebar with the red notch, KPI tiles, a
 * list with the active-row bar) and the one-time center picker floating at its corner. Pure CSS on --ecms-* tokens, so
 * it follows dark mode and mirrors in RTL. Hidden from assistive tech (the page text says the same).
 */
@Component({
  selector: 'ecms-app-window-mock',
  host: { 'aria-hidden': 'true' },
  template: `
    <svg class="chev" viewBox="0 0 320 520" focusable="false"><path d="M16 16 L304 260 L16 504 L118 260 Z" /></svg>
    <div class="win">
      <div class="bar">
        <span class="dots"><i></i><i></i><i></i></span>
        <span class="title" dir="ltr">ECMS Pro</span>
      </div>
      <div class="body">
        <div class="side">
          <img src="brand/mark.svg" alt="" width="22" height="22" />
          <i class="nav on"></i><i class="nav"></i><i class="nav"></i><i class="nav"></i><i class="nav short"></i>
        </div>
        <div class="main">
          <div class="top"><i class="line w30"></i><i class="avatar"></i></div>
          <div class="kpis">
            <div class="kpi"><i class="line w50"></i><b class="w40"></b></div>
            <div class="kpi"><i class="line w60"></i><b class="w30"></b></div>
            <div class="kpi due"><i class="line w40"></i><b class="w50"></b></div>
          </div>
          <div class="rows">
            @for (r of rows; track r) {
              <div class="row" [class.on]="r === 1"><i class="av"></i><i class="line" [style.inline-size.%]="r * 9 + 28"></i><i class="chip"></i></div>
            }
          </div>
        </div>
      </div>
    </div>
    <div class="picker">
      <img src="brand/mark.svg" alt="" width="26" height="26" />
      <span class="host" dir="ltr">{{ host() }}</span>
      <span class="ok"></span>
    </div>
  `,
  styles: `
    :host { position: relative; display: block; isolation: isolate; padding-block: 18px 30px; padding-inline: 8px 26px;
      overflow-x: clip; /* the decorative chevron must never make the page scroll sideways */ }

    /* the login hero's oversized outline chevron, peeking from behind the window */
    .chev {
      position: absolute; z-index: -1; inset-block-start: -6%; inset-inline-end: -4%; block-size: 92%; aspect-ratio: 320 / 520;
      transform: scaleX(var(--tui-inline, 1)); fill: none; stroke: var(--ecms-signal); stroke-width: 2; stroke-linejoin: round;
      vector-effect: non-scaling-stroke; opacity: .9;
    }

    .win {
      border: 1px solid var(--ecms-border); border-radius: 12px; overflow: hidden; background: var(--ecms-canvas);
      box-shadow: var(--ecms-elevation-2), 0 30px 60px -30px rgb(30 30 30 / 35%);
    }
    .bar {
      position: relative; display: flex; align-items: center; block-size: 30px; padding-inline: 12px;
      background: var(--ecms-surface-2); border-block-end: 1px solid var(--ecms-border);
    }
    .dots { display: flex; gap: 6px; }
    .dots i { inline-size: 9px; block-size: 9px; border-radius: 50%; background: var(--ecms-border-strong); }
    .title { position: absolute; inset-inline: 0; text-align: center; font-size: 11px; font-weight: 600; color: var(--ecms-text-2); pointer-events: none; }

    .body { display: grid; grid-template-columns: 22% 1fr; block-size: 240px; }
    .side { display: flex; flex-direction: column; gap: 9px; padding: 12px 10px; background: var(--ecms-sidebar-bg); }
    .side img { border-radius: 6px; margin-block-end: 6px; }
    .nav { position: relative; display: block; block-size: 9px; border-radius: 3px; background: rgb(255 255 255 / 14%); }
    .nav.on { background: rgb(255 255 255 / 30%); }
    .nav.on::before {
      content: ''; position: absolute; inset-inline-start: -10px; inset-block: 0; inline-size: 3px; border-radius: 0 3px 3px 0;
      background: var(--ecms-signal); transform: scaleX(var(--tui-inline, 1));
    }
    .nav.short { inline-size: 60%; }

    .main { display: flex; flex-direction: column; gap: 12px; padding: 0 14px 14px; min-inline-size: 0; }
    .top {
      display: flex; align-items: center; justify-content: space-between; block-size: 30px; margin-inline: -14px; padding-inline: 14px;
      background: var(--ecms-surface); border-block-end: 1px solid var(--ecms-border);
    }
    .avatar { inline-size: 16px; block-size: 16px; border-radius: 50%; background: var(--ecms-ink); }
    .line { display: block; block-size: 7px; border-radius: 4px; background: var(--ecms-surface-3); }
    .w30 { inline-size: 30%; } .w40 { inline-size: 40%; } .w50 { inline-size: 50%; } .w60 { inline-size: 60%; }

    .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .kpi { display: flex; flex-direction: column; gap: 8px; padding: 9px; border: 1px solid var(--ecms-border); border-radius: 7px; background: var(--ecms-surface); }
    .kpi b { display: block; block-size: 11px; border-radius: 3px; background: var(--ecms-text-3); }
    .kpi.due b { background: var(--ecms-signal); }

    .rows { display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: 7px; background: var(--ecms-surface); overflow: hidden; }
    .row { position: relative; display: flex; align-items: center; gap: 8px; block-size: 25px; padding-inline: 9px; }
    .row + .row { border-block-start: 1px solid var(--ecms-border); }
    .row.on { background: var(--ecms-surface-2); }
    .row.on::before {
      content: ''; position: absolute; inset-inline-start: 0; inset-block: 4px; inline-size: 3px; border-radius: 0 3px 3px 0;
      background: var(--ecms-signal); transform: scaleX(var(--tui-inline, 1));
    }
    .av { flex: none; inline-size: 11px; block-size: 11px; border-radius: 50%; background: var(--ecms-surface-3); }
    .row .line { flex: none; }
    .chip { margin-inline-start: auto; flex: none; inline-size: 26px; block-size: 9px; border-radius: 5px; background: var(--ecms-ok-bg); }

    /* the one-time center picker */
    .picker {
      position: absolute; inset-block-end: 0; inset-inline-end: 0; display: flex; align-items: center; gap: 9px;
      padding: 9px 12px; border: 1px solid var(--ecms-border); border-radius: 12px; background: var(--ecms-surface);
      box-shadow: var(--ecms-elevation-2); max-inline-size: 78%;
    }
    .picker img { flex: none; border-radius: 6px; }
    .host { font-size: 12px; font-weight: 500; color: var(--ecms-text); min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .ok {
      flex: none; inline-size: 18px; block-size: 18px; border-radius: 50%; background: var(--ecms-ok-bg); position: relative;
    }
    .ok::after {
      content: ''; position: absolute; inset-block-start: 4px; inset-inline-start: 6px; inline-size: 4px; block-size: 8px;
      border: solid var(--ecms-ok); border-width: 0 2px 2px 0; transform: rotate(45deg);
    }

    @media (max-width: 599.98px) {
      :host { padding-inline: 0 12px; padding-block-end: 26px; }
      .chev { display: none; }
      .body { block-size: 190px; }
      .kpi { padding: 7px; gap: 6px; }
      .rows .row:nth-child(n + 4) { display: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppWindowMock {
  /** the center address shown in the picker card */
  readonly host = input('demo.ecms.tadreb.live');
  protected readonly rows = [1, 2, 3, 4, 5];
}
