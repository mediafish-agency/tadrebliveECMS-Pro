/**
 * OWNER: L-W2. The form pieces every «التعلّم» staff screen shares (added to a component's `styles`), so a card title, a
 * hint, a switch with its hint, a list of radio cards and a segmented control look and line up the same on every page
 * (the quiz builder, the lesson editor, the course settings, the settings, the question editor, …):
 *   <h2 class="lrn-title">…</h2> <p class="hint">…</p>                     a card's title (the app's h2) and a hint
 *   <label class="lrn-toggle"><input tuiSwitch …/><span class="lrn-text"><span class="lrn-label">…</span>
 *     <span class="lrn-hint">…</span></span></label>                         a switch (or a checkbox) with its hint
 *   <div class="lrn-choices" role="radiogroup"><label class="lrn-choice" [class.on]>…</label></div>   radio cards
 *   <tui-segmented class="lrn-seg">                                         sized to its options, at the start edge
 * Logical properties only (RTL first).
 */
export const LRN_FORM_STYLES = `
  .lrn-title { margin: 0; font: var(--ecms-font-heading); color: var(--ecms-text); }
  .lrn-sub { margin: 0; font: var(--ecms-font-subheading); color: var(--ecms-text); }
  .lrn-head { display: flex; flex-direction: column; gap: 2px; }
  .hint { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-label); font-weight: 400; }
  small.hint, span.hint { font: var(--ecms-font-caption); }
  .hint.bad { color: var(--ecms-bad); }

  .lrn-toggles { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
  .lrn-toggle { display: flex; align-items: flex-start; gap: var(--ecms-space-3); inline-size: fit-content; max-inline-size: 100%; cursor: pointer; }
  /* the control (24px: a switch, a radio, a checkbox) sits on the label's first line, also 24px high */
  .lrn-toggle > input { flex: none; margin: 0; }
  .lrn-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
  .lrn-label { color: var(--ecms-text); font-weight: 500; line-height: 1.5rem; overflow-wrap: anywhere; }
  .lrn-label.strong { font-weight: 600; }
  .lrn-hint { color: var(--ecms-text-2); font: var(--ecms-font-caption); overflow-wrap: anywhere; }
  .lrn-toggle:has(> input:disabled) { cursor: default; }
  .lrn-toggle:has(> input:disabled) .lrn-label { color: var(--ecms-text-2); }

  /* an «off» switch reads as a control that can be turned on (Taiga's neutral track is almost white on a card) */
  input[tuiSwitch][data-appearance][data-appearance]:not(:checked):not(:disabled) { background: var(--ecms-border-strong); }

  .lrn-choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3); }
  .lrn-choices.one { grid-template-columns: minmax(0, 1fr); }
  .lrn-choices.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .lrn-choice {
    display: flex; align-items: flex-start; gap: var(--ecms-space-3); min-inline-size: 0; padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
    border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
    transition: border-color var(--ecms-dur) var(--ecms-ease), background-color var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
  }
  .lrn-choice:hover { background: var(--ecms-surface-2); }
  .lrn-choice.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
  .lrn-choice > input { flex: none; margin: 0; }
  .lrn-choice .lrn-text { flex: 1 1 auto; }
  .lrn-choice:has(> input:disabled) { cursor: default; }
  @media (max-width: 959.98px) { .lrn-choices.three { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 719.98px) { .lrn-choices, .lrn-choices.three { grid-template-columns: minmax(0, 1fr); } }

  fieldset.lrn-set { border: 0; padding: 0; margin: 0; min-inline-size: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
  fieldset.lrn-set > legend { padding: 0; margin-block-end: var(--ecms-space-2); }

  .lrn-seg { inline-size: fit-content; max-inline-size: 100%; align-self: flex-start; }
  /* filters: the whole strip at its width, scrolled sideways inside .lrn-scroll when the screen is narrower */
  .lrn-scroll { max-inline-size: 100%; overflow-x: auto; scrollbar-width: none; }
  .lrn-seg.wide { inline-size: max-content; max-inline-size: none; }
  @media (max-width: 599.98px) {
    .lrn-seg.fill { inline-size: 100%; }
    .lrn-seg.fill > * { flex: 1 1 0; min-inline-size: 0; }
    /* long options (the question types): one under the other */
    .lrn-seg.col-sm { flex-direction: column; inline-size: 100%; }
    .lrn-seg.col-sm > * { inline-size: 100%; }
  }
`;
