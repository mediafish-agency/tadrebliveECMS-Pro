/**
 * OWNER: W6 (Phase 4). The styles every tab panel of /portal/s/:id shares (lists as cards on a phone, a soft table on a
 * wide screen, status chips with a dot, skeleton rows), so each lazy panel carries only its own few rules.
 */
export const SECTION_STYLES = `
  :host { display: block; }
  .panel { display: flex; flex-direction: column; gap: 12px; }
  .panel-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
  .panel-head h2 { margin: 0; font: var(--ecms-font-heading); }
  .count { color: var(--ecms-text-2); font-size: 13px; }
  .box { background: var(--ecms-surface); border-radius: var(--portal-card-radius, var(--ecms-radius-l));
    box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1)); }
  .rows { list-style: none; margin: 0; padding: 4px 16px; }
  .row { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-block-end: 1px solid var(--ecms-border); min-inline-size: 0; }
  .row:last-child { border-block-end: 0; }
  .row-main { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
  .row-title { font-weight: 600; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
  .row-sub { color: var(--ecms-text-2); font-size: 13px; display: flex; flex-wrap: wrap; gap: 2px 6px; }
  .row-sub > * + *::before { content: '·'; margin-inline-end: 6px; color: var(--ecms-text-3); }
  .row-end { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; text-align: end; }
  .num { font-variant-numeric: tabular-nums; }
  .chip { --c: var(--ecms-text-2); display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
    line-height: 20px; white-space: nowrap; background: color-mix(in srgb, var(--c) 12%, transparent); color: var(--c); }
  .chip::before { content: ''; inline-size: 7px; block-size: 7px; border-radius: 50%; background: currentColor; }
  .chip.plain::before { display: none; }
  .tone-ok { --c: var(--ecms-ok); } .tone-warn { --c: var(--ecms-warn); } .tone-bad { --c: var(--ecms-bad); }
  .tone-info { --c: var(--ecms-info); } .tone-muted { --c: var(--ecms-text-2); }
  .tag { display: inline-block; padding: 0 8px; border-radius: 999px; background: var(--ecms-info-bg); color: var(--ecms-info); font-size: 11px; font-weight: 600; line-height: 18px; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px; text-align: center; color: var(--ecms-text-2); }
  .empty tui-icon { font-size: 28px; color: var(--ecms-text-3); }
  .empty strong { color: var(--ecms-text); font-weight: 600; }
  .sk { display: block; border-radius: var(--ecms-radius-s); }
  .sk-row { block-size: 44px; margin-block: 12px; }
  .more { display: flex; justify-content: center; padding: 4px 0 12px; }
`;
