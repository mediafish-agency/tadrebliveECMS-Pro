import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSegmented, TuiSelect } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import {
  LEARNING_PATHS, LRN_CIRCUIT_SYMBOLS, LRN_CIRCUIT_SYMBOL_LABELS, LRN_DIAGRAM_COLORS, LRN_DIAGRAM_COLOR_HEX, LRN_DIAGRAM_LIMITS, LRN_DIAGRAM_STROKES,
  LRN_DOC_LIMITS, LRN_TID, type LrnCircuitSymbol, type LrnDiagramColor, type LrnDiagramDto, type LrnDiagramShape, type LrnDiagramSpec, type LrnImageWidth,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { Toast } from '../../../core/feedback/toast.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { MediaPrepareError } from '../../site-editor/image-prepare';
import { LRN_IMAGE_INPUT_TYPES } from '../lrn-extensions';
import { prepareLrnImage } from '../lrn-image-prepare';
import {
  CIRCUIT_GLYPHS, boxGeometry, circuitLabelAt, circuitTransform, cleanLabel, dashArray, diagramUnit, fillOpacity, freehandPath, labelFontSize,
  lineGeometry, shapeBounds, strokeWidth, textDirection,
} from './diagram-geometry';
import {
  DEFAULT_STYLE, DIAGRAM_TOOLS, DiagramHistory, canvasForPicture, clampPt, diagramToSave, dragShape, isDrawn, moveShape, newDiagramSpec, restyle, startShape,
  type DiagramStyle, type DiagramTool, type Pt,
} from './diagram-model';
import type { LrnDiagramDialogData, LrnDiagramDialogResult } from './diagram-types';

/** One shape as the canvas draws it (every value computed: the template only binds). */
type ShapeView =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; sw: number; dash: string | null; cap: string; heads: string[] }
  | { t: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; cx: number; cy: number; rx: number; ry: number; color: string; sw: number; fill: string; fillOpacity: number | null }
  | { t: 'label'; x: number; y: number; size: number; color: string; anchor: string; dir: string; text: string }
  | { t: 'path'; d: string; color: string }
  | {
    t: 'circuit'; transform: string; color: string; d: readonly string[]; filled: readonly string[]; circles: readonly { cx: number; cy: number; r: number; fill: string }[];
    letter: string | null; lx: number; ly: number; lsize: number; label: { x: number; y: number; size: number; anchor: string; dir: string; text: string } | null;
  };

const TOOL_ICONS: Record<DiagramTool, string> = {
  select: '@tui.mouse-pointer-2', line: '@tui.minus', arrow: '@tui.move-up-right', double_arrow: '@tui.move-horizontal', rect: '@tui.square', ellipse: '@tui.circle',
  label: '@tui.type', freehand: '@tui.pencil', circuit: '@tui.zap',
};
const WIDTHS: LrnImageWidth[] = ['auto', 25, 50, 75, 100];
const SIZES = ['sm', 'md', 'lg'] as const;
const ROTATIONS = [0, 90, 180, 270] as const;

/**
 * «رسم توضيحي» (Phase 9b, L-D; docs/PHASE9-LMS-PLAN.md §7.7) — our own annotation tool, a lazy chunk of the staff
 * editor: a background picture (uploaded through the image pipeline) or a white canvas, and on it lines, arrows,
 * rectangles, ellipses, Arabic / Latin labels, freehand strokes (perfect-freehand) and circuit symbols, in the fixed
 * palette. The canvas is an inline SVG of THIS page drawn from diagram-geometry.ts — the server renders the same
 * geometry (diagram-svg.ts). The pointer draws; the keyboard selects from the list of shapes, moves the selected one
 * with the arrows (Shift: ×10) and deletes it. A save validates the spec (checkLrnDiagram), rasterizes a PNG copy in the
 * browser (bg + shapes → canvas → the image pipeline; best effort: print and WhatsApp), then POSTs a new diagram or PUTs
 * a new version; an unchanged drawing keeps its version (only the alt text / width change). A diagram this user cannot
 * open (another teacher's) keeps its drawing: alt text, width and delete only.
 */
@Component({
  selector: 'ecms-lrn-diagram-dialog',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiSegmented,
    TuiSelect, TuiTextfield,
  ],
  styles: `
    :host { display: block; }
    .dg { display: grid; gap: var(--ecms-space-3); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--ecms-space-1); }
    .bar .sep { inline-size: 1px; block-size: 20px; margin-inline: var(--ecms-space-1); background: var(--ecms-border-strong); }
    .tool-on { background: var(--ecms-ink-soft); }
    .style { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .swatches { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px; }
    .swatch {
      inline-size: 28px; block-size: 28px; border-radius: 50%; border: 2px solid var(--ecms-surface); box-shadow: 0 0 0 1px var(--ecms-border-strong);
      cursor: pointer; padding: 0;
    }
    .swatch[aria-checked='true'] { box-shadow: 0 0 0 2px var(--ecms-ink); }
    .swatch:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .group { display: grid; gap: 4px; min-inline-size: 0; }
    .group > .field-label { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .check { display: inline-flex; align-items: center; gap: var(--ecms-space-1); font: var(--ecms-font-label); cursor: pointer; min-block-size: 32px; }
    .wide { flex: 1 1 14rem; min-inline-size: 0; }
    .canvas-wrap { border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-m); overflow: hidden; background: var(--ecms-surface-2); }
    .canvas { display: block; inline-size: 100%; block-size: auto; max-block-size: 62vh; touch-action: none; cursor: crosshair; user-select: none; }
    .canvas.selecting { cursor: default; }
    .canvas:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .canvas .sel { fill: none; stroke: #0969da; stroke-dasharray: 6 4; pointer-events: none; }
    .hint { margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .shapes { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: var(--ecms-space-1); max-block-size: 7.5rem; overflow-y: auto; }
    .shapes li { display: inline-flex; align-items: center; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s); }
    .shapes li.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
    .shapes .pick { border: 0; background: none; font: var(--ecms-font-label); color: var(--ecms-text); padding: 4px 8px; cursor: pointer; max-inline-size: 16rem;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-block-size: 32px; }
    .widths { max-inline-size: 100%; overflow-x: auto; }
    .meta { display: grid; gap: var(--ecms-space-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: flex-end; }
    .actions .danger { margin-inline-end: auto; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    .note { margin: 0; padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-s); background: var(--ecms-warn-bg); color: var(--ecms-warn); font: var(--ecms-font-label); }
    input[type='file'] { display: none; }
  `,
  template: `
    <div class="dg" [attr.data-testid]="TID.editor.root + '-diagram'">
      @if (loadFailed()) { <p class="note" role="status">{{ 'learning.editor.diagram.loadFailed' | transloco }}</p> }
      @if (canDraw()) {
        <div class="bar" role="toolbar" [attr.aria-label]="'learning.editor.diagram.toolbar' | transloco">
          @for (t of tools; track t) {
            <button tuiIconButton type="button" size="s" appearance="flat" [iconStart]="toolIcon[t]" [class.tool-on]="tool() === t" [attr.aria-pressed]="tool() === t"
                    [attr.data-testid]="TID.editor.root + '-diagram-tool-' + t" (click)="pickTool(t)">{{ ('learning.editor.diagram.tools.' + t) | transloco }}</button>
          }
          <span class="sep" aria-hidden="true"></span>
          <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.undo-2" class="rtl-flip" [disabled]="!canUndo()" (click)="undo()">{{ 'learning.editor.tools.undo' | transloco }}</button>
          <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.redo-2" class="rtl-flip" [disabled]="!canRedo()" (click)="redo()">{{ 'learning.editor.tools.redo' | transloco }}</button>
          <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [disabled]="selected() === null" (click)="removeSelected()"
                  [attr.data-testid]="TID.editor.root + '-diagram-delete-shape'">{{ 'learning.editor.diagram.deleteShape' | transloco }}</button>
          <span class="sep" aria-hidden="true"></span>
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.image-plus" [loading]="bgBusy()" (click)="picker.click()"
                  [attr.data-testid]="TID.editor.root + '-diagram-bg'">{{ 'learning.editor.diagram.background' | transloco }}</button>
          @if (spec().background) {
            <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.image-off" (click)="removeBackground()">{{ 'learning.editor.diagram.backgroundRemove' | transloco }}</button>
          }
          <input #picker type="file" [accept]="accept" (change)="pickBackground($event)" [attr.data-testid]="TID.editor.root + '-diagram-bg-file'" />
        </div>

        <div class="style">
          <div class="group">
            <span class="field-label" id="lrn-dg-color">{{ 'learning.editor.diagram.color' | transloco }}</span>
            <div class="swatches" role="radiogroup" aria-labelledby="lrn-dg-color" (keydown)="swatchKey($event)">
              @for (c of colors; track c) {
                <button type="button" class="swatch" role="radio" [attr.aria-checked]="style().color === c" [attr.tabindex]="style().color === c ? 0 : -1"
                        [style.background]="hex[c]" [attr.aria-label]="('learning.editor.diagram.colors.' + c) | transloco" (click)="setStyle({ color: c })"></button>
              }
            </div>
          </div>
          @if (showsStroke()) {
            <div class="group">
              <span class="field-label" id="lrn-dg-stroke">{{ 'learning.editor.diagram.stroke' | transloco }}</span>
              <tui-segmented size="s" aria-labelledby="lrn-dg-stroke" [activeItemIndex]="strokeIndex()" (activeItemIndexChange)="setStyle({ stroke: strokes[$event]! })">
                @for (w of strokes; track w) { <button type="button">{{ w }}</button> }
              </tui-segmented>
            </div>
          }
          @if (showsDash()) {
            <label class="check"><input type="checkbox" [checked]="style().dash" (change)="setStyle({ dash: $any($event.target).checked })" />{{ 'learning.editor.diagram.dash' | transloco }}</label>
          }
          @if (showsFill()) {
            <label class="check"><input type="checkbox" [checked]="style().fill" (change)="setStyle({ fill: $any($event.target).checked })" />{{ 'learning.editor.diagram.fill' | transloco }}</label>
          }
          @if (showsLabel()) {
            <tui-textfield class="wide">
              <label tuiLabel for="lrn-dg-label">{{ 'learning.editor.diagram.labelText' | transloco }}</label>
              <input tuiInput id="lrn-dg-label" dir="auto" [maxLength]="textMax" [ngModel]="style().labelText" (ngModelChange)="setStyle({ labelText: $event })"
                     [attr.data-testid]="TID.editor.root + '-diagram-label'" />
            </tui-textfield>
            <div class="group">
              <span class="field-label" id="lrn-dg-size">{{ 'learning.editor.diagram.labelSize' | transloco }}</span>
              <tui-segmented size="s" aria-labelledby="lrn-dg-size" [activeItemIndex]="sizeIndex()" (activeItemIndexChange)="setStyle({ labelSize: sizes[$event]! })">
                @for (s of sizes; track s) { <button type="button">{{ ('learning.editor.diagram.sizes.' + s) | transloco }}</button> }
              </tui-segmented>
            </div>
          }
          @if (showsCircuit()) {
            <tui-textfield tuiChevron class="wide" [stringify]="symbolLabel">
              <label tuiLabel for="lrn-dg-symbol">{{ 'learning.editor.diagram.symbol' | transloco }}</label>
              <input tuiSelect id="lrn-dg-symbol" [ngModel]="style().symbol" (ngModelChange)="setStyle({ symbol: $event })" [attr.data-testid]="TID.editor.root + '-diagram-symbol'" />
              <tui-data-list *tuiDropdown>
                @for (s of symbols; track s) { <button tuiOption type="button" [value]="s">{{ symbolLabel(s) }}</button> }
              </tui-data-list>
            </tui-textfield>
            <div class="group">
              <span class="field-label" id="lrn-dg-rotate">{{ 'learning.editor.diagram.rotate' | transloco }}</span>
              <tui-segmented size="s" aria-labelledby="lrn-dg-rotate" [activeItemIndex]="rotateIndex()" (activeItemIndexChange)="setStyle({ rotate: rotations[$event]! })">
                @for (r of rotations; track r) { <button type="button" dir="ltr">{{ r }}°</button> }
              </tui-segmented>
            </div>
            <tui-textfield class="wide">
              <label tuiLabel for="lrn-dg-symlabel">{{ 'learning.editor.diagram.symbolLabel' | transloco }}</label>
              <input tuiInput id="lrn-dg-symlabel" dir="auto" maxlength="40" [ngModel]="style().symbolLabel" (ngModelChange)="setStyle({ symbolLabel: $event })" />
            </tui-textfield>
          }
        </div>
      }

      <div class="canvas-wrap">
        <svg #svg class="canvas" [class.selecting]="tool() === 'select'" [attr.viewBox]="'0 0 ' + spec().width + ' ' + spec().height" role="application" tabindex="0"
             [attr.aria-label]="'learning.editor.diagram.canvas' | transloco" aria-describedby="lrn-dg-hint" [attr.font-family]="font"
             [attr.data-testid]="TID.editor.root + '-diagram-canvas'"
             (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up()" (pointercancel)="up()" (keydown)="key($event)">
          @if (bgSrc(); as src) {
            <image class="bg" [attr.href]="src" x="0" y="0" [attr.width]="spec().width" [attr.height]="spec().height" preserveAspectRatio="none" />
          } @else {
            <rect class="bg" x="0" y="0" [attr.width]="spec().width" [attr.height]="spec().height" fill="#ffffff" />
          }
          @for (v of view(); track $index) {
            <g [attr.data-i]="$index">
              @switch (v.t) {
                @case ('line') {
                  <line [attr.x1]="$any(v).x1" [attr.y1]="$any(v).y1" [attr.x2]="$any(v).x2" [attr.y2]="$any(v).y2" [attr.stroke]="$any(v).color" [attr.stroke-width]="$any(v).sw"
                        [attr.stroke-dasharray]="$any(v).dash" [attr.stroke-linecap]="$any(v).cap" />
                  @for (p of $any(v).heads; track $index) {
                    <polygon [attr.points]="p" [attr.fill]="$any(v).color" [attr.stroke]="$any(v).color" [attr.stroke-width]="unit()" stroke-linejoin="round" />
                  }
                }
                @case ('rect') {
                  <rect [attr.x]="$any(v).x" [attr.y]="$any(v).y" [attr.width]="$any(v).w" [attr.height]="$any(v).h" [attr.fill]="$any(v).fill" [attr.fill-opacity]="$any(v).fillOpacity"
                        [attr.stroke]="$any(v).color" [attr.stroke-width]="$any(v).sw" stroke-linejoin="round" />
                }
                @case ('ellipse') {
                  <ellipse [attr.cx]="$any(v).cx" [attr.cy]="$any(v).cy" [attr.rx]="$any(v).rx" [attr.ry]="$any(v).ry" [attr.fill]="$any(v).fill" [attr.fill-opacity]="$any(v).fillOpacity"
                           [attr.stroke]="$any(v).color" [attr.stroke-width]="$any(v).sw" />
                }
                @case ('label') {
                  <text [attr.x]="$any(v).x" [attr.y]="$any(v).y" [attr.font-size]="$any(v).size" [attr.fill]="$any(v).color" [attr.text-anchor]="$any(v).anchor"
                        [attr.direction]="$any(v).dir" unicode-bidi="embed">{{ $any(v).text }}</text>
                }
                @case ('path') { <path [attr.d]="$any(v).d" [attr.fill]="$any(v).color" stroke="none" /> }
                @case ('circuit') {
                  <g [attr.transform]="$any(v).transform" fill="none" [attr.stroke]="$any(v).color" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    @for (d of $any(v).d; track $index) { <path [attr.d]="d" /> }
                    @for (d of $any(v).filled; track $index) { <path [attr.d]="d" [attr.fill]="$any(v).color" stroke="none" /> }
                    @for (c of $any(v).circles; track $index) { <circle [attr.cx]="c.cx" [attr.cy]="c.cy" [attr.r]="c.r" [attr.fill]="c.fill" /> }
                  </g>
                  @if ($any(v).letter) {
                    <text [attr.x]="$any(v).lx" [attr.y]="$any(v).ly" dy="0.35em" [attr.font-size]="$any(v).lsize" font-weight="600" [attr.fill]="$any(v).color" text-anchor="middle">{{ $any(v).letter }}</text>
                  }
                  @if ($any(v).label; as l) {
                    <text [attr.x]="l.x" [attr.y]="l.y" [attr.font-size]="l.size" [attr.fill]="$any(v).color" [attr.text-anchor]="l.anchor" [attr.direction]="l.dir" unicode-bidi="embed">{{ l.text }}</text>
                  }
                }
              }
            </g>
          }
          @if (selBox(); as b) { <rect class="sel" [attr.x]="b.x" [attr.y]="b.y" [attr.width]="b.w" [attr.height]="b.h" [attr.stroke-width]="unit() * 1.5" /> }
        </svg>
      </div>
      <p class="hint" id="lrn-dg-hint">{{ 'learning.editor.diagram.canvasHint' | transloco }}</p>
      @if (problem()) { <tui-error [error]="problem()" /> }

      @if (spec().shapes.length) {
        <ol class="shapes" [attr.aria-label]="'learning.editor.diagram.shapes' | transloco: { n: spec().shapes.length }">
          @for (s of spec().shapes; track $index; let i = $index) {
            <li [class.on]="selected() === i">
              <button type="button" class="pick" [attr.aria-pressed]="selected() === i" (click)="select(i)">{{ shapeName(s) }}</button>
              @if (canDraw()) {
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="removeAt(i)">{{ 'learning.editor.diagram.deleteShape' | transloco }}</button>
              }
            </li>
          }
        </ol>
      }

      <div class="meta">
        <tui-textfield>
          <label tuiLabel for="lrn-dg-title">{{ 'learning.editor.diagram.title' | transloco }}</label>
          <input tuiInput id="lrn-dg-title" dir="auto" [maxLength]="titleMax" [ngModel]="title()" (ngModelChange)="title.set($event)" [disabled]="!canDraw()" />
        </tui-textfield>
        <div class="field">
          <tui-textfield [invalid]="altShown() && !alt().trim()">
            <label tuiLabel for="lrn-dg-alt">{{ 'learning.editor.diagram.alt' | transloco }}</label>
            <input tuiInput id="lrn-dg-alt" dir="auto" required [maxLength]="altMax" [ngModel]="alt()" (ngModelChange)="alt.set($event)" (blur)="altTouched.set(true)"
                   [attr.data-testid]="TID.editor.root + '-diagram-alt'" />
          </tui-textfield>
          @if (altShown() && !alt().trim()) { <tui-error [error]="'learning.editor.diagram.altMissing' | transloco" /> }
          @else { <small class="field-hint">{{ 'learning.editor.diagram.altHint' | transloco }}</small> }
        </div>
      </div>
      <div class="field">
        <span class="field-label" id="lrn-dg-width">{{ 'learning.editor.image.width' | transloco }}</span>
        <div class="widths">
          <tui-segmented size="s" aria-labelledby="lrn-dg-width" [activeItemIndex]="widthIndex()" (activeItemIndexChange)="width.set(widths[$event]!)">
            @for (w of widths; track w) { <button type="button">{{ w === 'auto' ? ('learning.editor.image.widthAuto' | transloco) : w + '%' }}</button> }
          </tui-segmented>
        </div>
      </div>

      <div class="actions">
        @if (data.attrs) {
          <button tuiButton type="button" size="m" appearance="secondary-destructive" class="danger" iconStart="@tui.trash-2" (click)="ctx.close({ delete: true })">{{ 'learning.editor.diagram.delete' | transloco }}</button>
        }
        <button tuiButton type="button" size="m" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" size="m" appearance="accent" [loading]="busy()" [disabled]="!canSave()" (click)="save()" [attr.data-testid]="TID.editor.root + '-diagram-save'">
          {{ (data.attrs ? 'common.save' : 'learning.editor.diagram.insert') | transloco }}
        </button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnDiagramDialog {
  protected readonly ctx = dialogContext<LrnDiagramDialogData, LrnDiagramDialogResult>();
  protected readonly data = this.ctx.data;
  private readonly http = inject(HttpClient);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly doc = inject(DOCUMENT);
  protected readonly TID = LRN_TID;
  protected readonly tools = DIAGRAM_TOOLS;
  protected readonly toolIcon = TOOL_ICONS;
  protected readonly colors = LRN_DIAGRAM_COLORS;
  protected readonly hex = LRN_DIAGRAM_COLOR_HEX;
  protected readonly strokes = LRN_DIAGRAM_STROKES;
  protected readonly sizes = SIZES;
  protected readonly rotations = ROTATIONS;
  protected readonly symbols = LRN_CIRCUIT_SYMBOLS;
  protected readonly widths = WIDTHS;
  protected readonly accept = LRN_IMAGE_INPUT_TYPES.join(',');
  protected readonly textMax = LRN_DIAGRAM_LIMITS.textMax;
  protected readonly titleMax = LRN_DIAGRAM_LIMITS.titleMax;
  protected readonly altMax = LRN_DOC_LIMITS.altMax;
  protected readonly font = "Rubik, 'Noto Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif";
  private readonly svg = viewChild<ElementRef<SVGSVGElement>>('svg');

  protected readonly spec = signal<LrnDiagramSpec>(newDiagramSpec());
  private loaded = JSON.stringify(this.spec());
  protected readonly tool = signal<DiagramTool>('arrow');
  protected readonly style = signal<DiagramStyle>({ ...DEFAULT_STYLE });
  protected readonly selected = signal<number | null>(null);
  protected readonly title = signal('');
  private loadedTitle = '';
  protected readonly alt = signal(this.data.attrs?.alt ?? '');
  protected readonly altTouched = signal(false);
  protected readonly width = signal<LrnImageWidth>(this.data.attrs?.width ?? 100);
  protected readonly busy = signal(false);
  protected readonly bgBusy = signal(false);
  protected readonly loadFailed = signal(false);
  protected readonly loading = signal(!!this.data.attrs?.diagramId);
  protected readonly problem = signal('');
  private readonly history = new DiagramHistory();
  private readonly historyTick = signal(0);
  /** the shape being drawn (not yet in the spec) and the press it started from */
  private readonly drawing = signal<{ shape: LrnDiagramShape; origin: Pt } | null>(null);
  private moving: { index: number; origin: Pt; before: LrnDiagramShape; shapes: LrnDiagramShape[] } | null = null;

  protected readonly unit = computed(() => diagramUnit(this.spec().width, this.spec().height));
  protected readonly canDraw = computed(() => !this.loadFailed() && !this.loading());
  protected readonly canUndo = computed(() => (this.historyTick(), this.history.canUndo));
  protected readonly canRedo = computed(() => (this.historyTick(), this.history.canRedo));
  protected readonly widthIndex = computed(() => Math.max(0, WIDTHS.indexOf(this.width())));
  protected readonly strokeIndex = computed(() => Math.max(0, (LRN_DIAGRAM_STROKES as readonly number[]).indexOf(this.style().stroke)));
  protected readonly sizeIndex = computed(() => Math.max(0, SIZES.indexOf(this.style().labelSize)));
  protected readonly rotateIndex = computed(() => Math.max(0, ROTATIONS.indexOf(this.style().rotate)));
  protected readonly altShown = computed(() => this.altTouched() || !!this.data.attrs);
  protected readonly canSave = computed(() => !!this.alt().trim() && !this.busy() && !this.loading() && (this.loadFailed() || this.spec().shapes.length > 0 || !!this.spec().background));

  /** which style controls the current tool / the selected shape uses */
  private readonly subject = computed<string>(() => {
    const i = this.selected();
    return i !== null && this.spec().shapes[i] ? this.spec().shapes[i]!.kind : this.tool();
  });
  protected readonly showsStroke = computed(() => ['line', 'arrow', 'double_arrow', 'rect', 'ellipse', 'freehand'].includes(this.subject()));
  protected readonly showsDash = computed(() => ['line', 'arrow', 'double_arrow'].includes(this.subject()));
  protected readonly showsFill = computed(() => ['rect', 'ellipse'].includes(this.subject()));
  protected readonly showsLabel = computed(() => this.subject() === 'label');
  protected readonly showsCircuit = computed(() => this.subject() === 'circuit');

  /** the background's best variant (≤ 1280 wide) */
  protected readonly bgSrc = computed(() => {
    const bg = this.spec().background;
    if (!bg) return null;
    const v = this.data.media.variants(bg.mediaId)();
    if (!v?.length) return null;
    const sorted = [...v].sort((a, b) => a.w - b.w);
    return (sorted.filter((x) => x.w <= 1280).pop() ?? sorted[0]!).path;
  });

  protected readonly view = computed<ShapeView[]>(() => {
    const { width: w, height: h } = this.spec();
    const u = this.unit();
    const d = this.drawing();
    return [...this.spec().shapes, ...(d ? [d.shape] : [])].map((s) => shapeView(s, u, w, h));
  });

  protected readonly selBox = computed(() => {
    const i = this.selected();
    const s = i === null ? null : this.spec().shapes[i];
    if (!s) return null;
    const b = shapeBounds(s, this.spec().width, this.spec().height);
    const pad = 4 * this.unit();
    return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
  });

  protected readonly symbolLabel = (s: LrnCircuitSymbol): string => this.i18n.l(LRN_CIRCUIT_SYMBOL_LABELS[s]);

  constructor() {
    const a = this.data.attrs;
    if (a?.diagramId && a.version) {
      firstValueFrom(this.http.get<LrnDiagramDto>(`${LEARNING_PATHS.diagram(a.diagramId)}?version=${a.version}`)).then(
        (d) => {
          const spec = d.spec as LrnDiagramSpec;
          this.spec.set(spec);
          this.loaded = JSON.stringify(spec);
          this.title.set(d.title);
          this.loadedTitle = d.title;
          this.data.media.rememberDiagram(d, a.version!);
          this.tool.set('select');
          this.loading.set(false);
        },
        () => {
          this.loadFailed.set(true);
          this.loading.set(false);
        },
      );
    }
  }

  /* ---------------------------------------------------------------- tools and style */

  protected pickTool(t: DiagramTool): void {
    this.tool.set(t);
    if (t !== 'select') this.selected.set(null);
  }

  protected setStyle(patch: Partial<DiagramStyle>): void {
    this.style.update((s) => ({ ...s, ...patch }));
    const i = this.selected();
    const shape = i === null ? null : this.spec().shapes[i];
    if (i !== null && shape) {
      const next = restyle(shape, patch);
      if (JSON.stringify(next) !== JSON.stringify(shape)) this.commit(this.spec().shapes.map((x, j) => (j === i ? next : x)));
    }
  }

  protected swatchKey(e: KeyboardEvent): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const rtl = this.i18n.isRtl() && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') ? -1 : 1;
    const i = (LRN_DIAGRAM_COLORS.indexOf(this.style().color) + step * rtl + LRN_DIAGRAM_COLORS.length) % LRN_DIAGRAM_COLORS.length;
    this.setStyle({ color: LRN_DIAGRAM_COLORS[i]! });
    ((e.currentTarget as HTMLElement).querySelectorAll('button')[i] as HTMLElement | undefined)?.focus();
  }

  /** Select a shape (its style shows in the controls). */
  protected select(i: number | null): void {
    this.selected.set(i);
    const s = i === null ? null : this.spec().shapes[i];
    if (!s) return;
    const patch: Partial<DiagramStyle> = { color: s.color };
    if ('stroke' in s) patch.stroke = s.stroke as DiagramStyle['stroke'];
    if (s.kind === 'line' || s.kind === 'arrow' || s.kind === 'double_arrow') patch.dash = !!s.dash;
    if (s.kind === 'rect' || s.kind === 'ellipse') patch.fill = !!s.fill;
    if (s.kind === 'label') Object.assign(patch, { labelSize: s.size, labelText: s.text });
    if (s.kind === 'circuit') Object.assign(patch, { symbol: s.symbol, rotate: s.rotate, symbolLabel: s.label ?? '' });
    this.style.update((x) => ({ ...x, ...patch }));
  }

  private commit(shapes: LrnDiagramShape[]): void {
    this.history.push(this.spec().shapes);
    this.spec.update((s) => ({ ...s, shapes }));
    this.historyTick.update((n) => n + 1);
    this.problem.set('');
  }

  protected undo(): void {
    const prev = this.history.undo(this.spec().shapes);
    if (!prev) return;
    this.spec.update((s) => ({ ...s, shapes: prev }));
    this.selected.set(null);
    this.historyTick.update((n) => n + 1);
  }

  protected redo(): void {
    const next = this.history.redo(this.spec().shapes);
    if (!next) return;
    this.spec.update((s) => ({ ...s, shapes: next }));
    this.selected.set(null);
    this.historyTick.update((n) => n + 1);
  }

  protected removeAt(i: number): void {
    this.commit(this.spec().shapes.filter((_s, j) => j !== i));
    this.selected.set(null);
  }

  protected removeSelected(): void {
    const i = this.selected();
    if (i !== null) this.removeAt(i);
  }

  protected shapeName(s: LrnDiagramShape): string {
    const kind = this.i18n.t(`learning.editor.diagram.kinds.${s.kind}`);
    const color = this.i18n.t(`learning.editor.diagram.colors.${s.color}`);
    if (s.kind === 'label') return `${kind}: ${s.text}`;
    if (s.kind === 'circuit') return `${this.symbolLabel(s.symbol)}${s.label ? ` (${s.label})` : ''}`;
    return `${kind} · ${color}`;
  }

  /* ---------------------------------------------------------------- the pointer and the keyboard */

  private toPoint(e: PointerEvent): Pt | null {
    const svg = this.svg()?.nativeElement;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return clampPt([p.x, p.y], this.spec().width, this.spec().height);
  }

  protected down(e: PointerEvent): void {
    if (!this.canDraw() || e.button > 0) return;
    const at = this.toPoint(e);
    if (!at) return;
    const svg = this.svg()!.nativeElement;
    if (this.tool() === 'select') {
      const g = (e.target as Element).closest('[data-i]');
      const i = g ? Number(g.getAttribute('data-i')) : null;
      this.select(i !== null && i < this.spec().shapes.length ? i : null);
      if (i !== null && i < this.spec().shapes.length) {
        this.moving = { index: i, origin: at, before: this.spec().shapes[i]!, shapes: this.spec().shapes };
        svg.setPointerCapture?.(e.pointerId);
      }
      return;
    }
    if (this.spec().shapes.length >= LRN_DIAGRAM_LIMITS.shapesMax) {
      this.problem.set(this.i18n.t('learning.editor.diagram.tooMany'));
      return;
    }
    const shape = startShape(this.tool(), at, this.style());
    if (!shape) {
      if (this.tool() === 'label') {
        this.problem.set(this.i18n.t('learning.editor.diagram.labelFirst'));
        this.doc.getElementById('lrn-dg-label')?.focus();
      }
      return;
    }
    e.preventDefault();
    if (shape.kind === 'label' || shape.kind === 'circuit') {
      this.commit([...this.spec().shapes, shape]);
      return;
    }
    this.drawing.set({ shape, origin: at });
    svg.setPointerCapture?.(e.pointerId);
  }

  protected move(e: PointerEvent): void {
    const d = this.drawing();
    const m = this.moving;
    if (!d && !m) return;
    const at = this.toPoint(e);
    if (!at) return;
    if (d) this.drawing.set({ ...d, shape: dragShape(d.shape, d.origin, at) });
    else if (m) {
      const moved = moveShape(m.before, at[0] - m.origin[0], at[1] - m.origin[1], this.spec().width, this.spec().height);
      this.spec.update((s) => ({ ...s, shapes: s.shapes.map((x, j) => (j === m.index ? moved : x)) }));
    }
  }

  protected up(): void {
    const d = this.drawing();
    if (d) {
      this.drawing.set(null);
      if (isDrawn(d.shape)) this.commit([...this.spec().shapes, d.shape]);
    }
    const m = this.moving;
    if (m) {
      this.moving = null;
      const now = this.spec().shapes;
      if (JSON.stringify(now[m.index]) !== JSON.stringify(m.before)) {
        this.history.push(m.shapes);
        this.historyTick.update((n) => n + 1);
      }
    }
  }

  protected key(e: KeyboardEvent): void {
    const i = this.selected();
    if (e.key === 'Escape' && i !== null) {
      e.stopPropagation();
      this.selected.set(null);
      return;
    }
    if (i === null || !this.canDraw()) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.removeAt(i);
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const delta: Record<string, Pt> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const dd = delta[e.key];
    if (!dd) return;
    e.preventDefault();
    const s = this.spec().shapes[i]!;
    this.commit(this.spec().shapes.map((x, j) => (j === i ? moveShape(s, dd[0], dd[1], this.spec().width, this.spec().height) : x)));
  }

  /* ---------------------------------------------------------------- the background */

  protected async pickBackground(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    if (f.type === 'image/svg+xml' || (f.type && !(LRN_IMAGE_INPUT_TYPES as readonly string[]).includes(f.type))) {
      this.toast.error({ message: this.i18n.t('learning.editor.image.errors.unsupported') });
      return;
    }
    this.bgBusy.set(true);
    this.ctx.busy(true);
    try {
      const media = await this.data.media.upload(await prepareLrnImage(f, f.name));
      const size = canvasForPicture(media.width ?? 800, media.height ?? 500);
      this.history.push(this.spec().shapes);
      this.spec.update((s) => ({
        ...s, ...size, background: { mediaId: media.id }, shapes: s.shapes.map((x) => moveShape(x, 0, 0, size.width, size.height)),
      }));
      this.historyTick.update((n) => n + 1);
    } catch (err) {
      if (err instanceof MediaPrepareError) this.toast.error({ message: this.i18n.t(`learning.editor.image.errors.${err.code}`) });
      else this.toast.error(err);
    } finally {
      this.bgBusy.set(false);
      this.ctx.busy(false);
    }
  }

  protected removeBackground(): void {
    this.spec.update((s) => ({ ...s, background: null }));
  }

  /* ---------------------------------------------------------------- save */

  protected async save(): Promise<void> {
    this.altTouched.set(true);
    const alt = this.alt().trim().slice(0, LRN_DOC_LIMITS.altMax);
    if (!alt) return;
    const a = this.data.attrs;
    const changed = JSON.stringify(this.spec()) !== this.loaded || !a?.diagramId;
    const titleChanged = this.title().trim() !== this.loadedTitle;
    if (this.loadFailed() || (!changed && !titleChanged)) {
      this.ctx.close({ attrs: { diagramId: a?.diagramId ?? null, version: a?.version ?? null, alt, width: this.width() } });
      return;
    }
    const check = diagramToSave(this.spec());
    if (!check.ok) {
      this.problem.set(this.i18n.t('learning.editor.diagram.invalid', { message: check.message }));
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const pngMediaId = changed ? await this.raster().catch(() => null) : undefined;
      const body = { title: this.title().trim(), spec: check.spec, ...(pngMediaId !== undefined ? { pngMediaId } : {}) };
      const d = a?.diagramId
        ? await firstValueFrom(this.http.put<LrnDiagramDto>(LEARNING_PATHS.diagram(a.diagramId), body))
        : await firstValueFrom(this.http.post<LrnDiagramDto>(LEARNING_PATHS.diagrams, body));
      this.data.media.rememberDiagram(d);
      this.ctx.close({ attrs: { diagramId: d.id, version: d.currentVersion, alt, width: this.width() } });
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }

  /**
   * The PNG copy (print, WhatsApp): the background and the shapes drawn into a canvas (≤ 1280 wide) and sent through the
   * image pipeline (WebP variants; checkMediaImage on the server). Best effort: null when the browser cannot (a picture
   * from another origin taints the canvas) — the diagram is saved without it.
   */
  private async raster(): Promise<number | null> {
    const svg = this.svg()?.nativeElement;
    if (!svg) return null;
    const { width: w, height: h } = this.spec();
    const scale = Math.min(1, 1280 / w);
    const canvas = this.doc.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    const load = (src: string) => new Promise<HTMLImageElement>((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => fail(new Error('raster'));
      img.src = src;
    });
    const bg = this.bgSrc();
    if (bg) g.drawImage(await load(bg), 0, 0, canvas.width, canvas.height);
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.querySelectorAll('.sel, .bg').forEach((n) => n.remove());
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(w));
    clone.setAttribute('height', String(h));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
    try {
      g.drawImage(await load(url), 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(url);
    }
    const png = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    if (!png) return null;
    const m = await this.data.media.upload(await prepareLrnImage(png, `${this.title().trim() || 'diagram'}.png`));
    return m.id;
  }
}

/** One shape's drawing values (the same geometry as the server's diagram-svg.ts). */
function shapeView(s: LrnDiagramShape, unit: number, width: number, height: number): ShapeView {
  const hex = (c: LrnDiagramColor) => LRN_DIAGRAM_COLOR_HEX[c] ?? LRN_DIAGRAM_COLOR_HEX.ink;
  switch (s.kind) {
    case 'line': case 'arrow': case 'double_arrow': {
      const g = lineGeometry(s, unit);
      return {
        t: 'line', x1: g.from[0], y1: g.from[1], x2: g.to[0], y2: g.to[1], color: hex(s.color), sw: strokeWidth(s.stroke, unit),
        dash: dashArray(s.stroke, unit, s.dash), cap: s.dash ? 'butt' : 'round', heads: g.heads,
      };
    }
    case 'rect': case 'ellipse': {
      const b = boxGeometry(s);
      return { t: s.kind, ...b, color: hex(s.color), sw: strokeWidth(s.stroke, unit), fill: s.fill ? hex(s.fill) : 'none', fillOpacity: fillOpacity(s.fill) };
    }
    case 'label': {
      const text = cleanLabel(s.text);
      return { t: 'label', x: s.at[0], y: s.at[1], size: labelFontSize(s.size, width, height), color: hex(s.color), anchor: s.anchor, dir: textDirection(text), text };
    }
    case 'freehand': return { t: 'path', d: freehandPath(s.points, s.stroke, unit), color: hex(s.color) };
    case 'circuit': {
      const g = CIRCUIT_GLYPHS[s.symbol];
      const c = hex(s.color);
      const at = circuitLabelAt(s.at, s.rotate, unit);
      const text = s.label ? cleanLabel(s.label) : '';
      return {
        t: 'circuit', transform: circuitTransform(s.at, s.rotate, unit), color: c, d: g.d, filled: g.filled ?? [],
        circles: (g.circles ?? []).map((k) => ({ cx: k.cx, cy: k.cy, r: k.r, fill: k.fill === 'solid' ? c : LRN_DIAGRAM_COLOR_HEX.white })),
        letter: g.letter ?? null, lx: s.at[0], ly: s.at[1], lsize: 15 * unit,
        label: text ? { x: at.x, y: at.y, size: at.size, anchor: s.rotate === 90 || s.rotate === 270 ? 'start' : 'middle', dir: textDirection(text), text } : null,
      };
    }
  }
}
