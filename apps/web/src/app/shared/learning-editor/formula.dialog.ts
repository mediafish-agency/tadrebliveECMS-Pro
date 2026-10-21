import {
  ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, afterNextRender, computed, effect, inject, signal, viewChild, type OnDestroy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiSwitch, TuiTabs, TuiTextarea } from '@taiga-ui/kit';
import { LRN_DOC_LIMITS, LRN_TID, chemLatex, lrnKatexOptions, type LrnPaletteEntry } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { loadKatex, type KatexApi } from '../learning-content/katex-loader';
import { LrnMathDirective } from '../learning-content/lrn-math.directive';
import { chemEntryText, entryPreview, insertEntry, paletteGroupsFor, sourceProblem } from './formula-text';
import { createMathfield, mathliveInsertText, type LrnMathfield } from './mathlive-loader';

export interface LrnFormulaDialogData {
  kind: 'math' | 'chem';
  source: string;
  display: boolean;
  /** an existing node (the dialog offers «حذف») */
  editing: boolean;
}

export type LrnFormulaDialogResult = { kind: 'math' | 'chem'; source: string; display: boolean } | { delete: true };

type Tab = 'visual' | 'latex' | 'chem';

/**
 * The equation popover (L-W1; docs/PHASE9-LMS-PLAN.md §7.6), opened by Ctrl/⌘ + M, the toolbar's «معادلة» /
 * «معادلة كيميائية» or a click on a formula:
 *  - «محرر المعادلات»: MathLive's <math-field> (its own lazy chunk, mathlive-loader.ts) with its virtual keyboard; an
 *    RTL page around an LTR field;
 *  - «LaTeX»: a monospace field with a live KaTeX preview and KaTeX's parse error;
 *  - «كيمياء»: mhchem text (`2H2 + O2 -> 2H2O`), previewed as `\ce{…}` (a `chem` / `chemBlock` node).
 * The palettes (LRN_PALETTES) insert into the active tab. «في سطر مستقل» = a block formula. A formula KaTeX cannot
 * parse cannot be saved (the server's content check would refuse it: learn_latex_invalid). Ctrl/⌘ + Enter saves.
 */
@Component({
  selector: 'ecms-lrn-formula-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiHint, TuiInput, TuiLabel, TuiLoader, TuiTextfield, TuiSwitch, TuiTabs, TuiTextarea, LrnMathDirective],
  host: { '(keydown.control.enter)': 'save()', '(keydown.meta.enter)': 'save()' },
  styles: `
    :host { display: block; }
    .tabs { margin-block-end: var(--ecms-space-3); }
    .mf-host { min-block-size: 64px; }
    .mf-host math-field {
      display: block; inline-size: 100%; box-sizing: border-box; font-size: 1.5em; padding: var(--ecms-space-2) var(--ecms-space-3);
      border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
    }
    .mf-host math-field:focus-within { outline: 2px solid var(--ecms-focus); outline-offset: 1px; }
    .mono textarea, .mono input { font-family: ui-monospace, Menlo, Consolas, monospace; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); justify-content: space-between; }
    .switch { display: inline-flex; align-items: center; gap: var(--ecms-space-2); font: var(--ecms-font-label); }
    .preview {
      margin-block: var(--ecms-space-3); padding: var(--ecms-space-3); min-block-size: 56px; display: grid; place-items: center;
      border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m); overflow-x: auto; font-size: 18px;
    }
    .preview .empty { color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .err { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .groups { display: flex; gap: var(--ecms-space-1); overflow-x: auto; padding-block-end: var(--ecms-space-1); }
    .groups button { flex: none; }
    .entries { display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: var(--ecms-space-1); margin-block: var(--ecms-space-2); }
    .entry {
      min-block-size: 48px; padding: var(--ecms-space-1); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); cursor: pointer; font-size: 15px; overflow: hidden;
    }
    .entry:hover { background: var(--ecms-surface-2); }
    .entry:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 1px; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: flex-end; margin-block-start: var(--ecms-space-3); }
    .actions .danger { margin-inline-end: auto; }
  `,
  template: `
    <div [attr.data-testid]="TID.editor.math">
      <tui-tabs class="tabs" [activeItemIndex]="tabIndex()" (activeItemIndexChange)="setTab(tabs[$event]!)">
        @for (t of tabs; track t) {
          <button tuiTab type="button" [attr.data-testid]="TID.editor.math + '-tab-' + t">{{ 'learning.editor.formula.tabs.' + t | transloco }}</button>
        }
      </tui-tabs>

      @switch (tab()) {
        @case ('visual') {
          <div class="mf-host" #mfHost dir="ltr"></div>
          @if (mfState() === 'loading') { <tui-loader size="s" [attr.aria-label]="'learning.editor.formula.loading' | transloco" /> }
          @if (mfState() === 'failed') { <p class="err" role="alert">{{ 'learning.editor.formula.loadFailed' | transloco }}</p> }
          @if (mfState() === 'ready') {
            <div class="row">
              <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.keyboard" (click)="toggleKeyboard()">{{ 'learning.editor.formula.keyboard' | transloco }}</button>
            </div>
          }
        }
        @case ('latex') {
          <tui-textfield class="mono">
            <label tuiLabel>{{ 'learning.editor.formula.latexLabel' | transloco }}</label>
            <textarea #latexField tuiTextarea dir="ltr" spellcheck="false" autocomplete="off" [min]="3" [max]="8" [attr.maxlength]="latexMax"
                      [ngModel]="latex()" (ngModelChange)="latex.set($event)" [attr.data-testid]="TID.editor.math + '-latex'"></textarea>
          </tui-textfield>
        }
        @case ('chem') {
          <tui-textfield class="mono">
            <label tuiLabel>{{ 'learning.editor.formula.chemLabel' | transloco }}</label>
            <input #chemField tuiInput dir="ltr" spellcheck="false" autocomplete="off" [maxLength]="ceMax" [ngModel]="ce()" (ngModelChange)="ce.set($event)"
                   [attr.data-testid]="TID.editor.math + '-chem'" />
          </tui-textfield>
          <small class="field-hint">{{ 'learning.editor.formula.chemHint' | transloco }} <bdi dir="ltr">2H2 + O2 -> 2H2O</bdi></small>
        }
      }

      <div class="row" style="margin-block-start: var(--ecms-space-3)">
        <label class="switch">
          <input tuiSwitch type="checkbox" [ngModel]="display()" (ngModelChange)="display.set(!!$event)" [attr.data-testid]="TID.editor.math + '-display'" />
          {{ 'learning.editor.formula.display' | transloco }}
        </label>
      </div>

      <div class="preview" [attr.aria-label]="'learning.editor.formula.preview' | transloco" role="group">
        @if (currentSource().trim()) {
          @if (kind() === 'chem') { <span ecmsLrnMath [chem]="ce()" [display]="display()"></span> }
          @else { <span ecmsLrnMath [latex]="latex()" [display]="display()"></span> }
        } @else {
          <span class="empty">{{ 'learning.editor.formula.empty' | transloco }}</span>
        }
      </div>
      <p class="err" aria-live="polite">{{ problemText() }}</p>

      <div role="group" [attr.aria-label]="'learning.editor.formula.palettes' | transloco">
        <div class="groups">
          @for (g of groups(); track g.key) {
            <button tuiButton type="button" size="xs" [appearance]="g.key === groupKey() ? 'accent' : 'secondary'" [attr.aria-pressed]="g.key === groupKey()"
                    (click)="groupKey.set(g.key)">{{ i18n.l(g.label) }}</button>
          }
        </div>
        <div class="entries">
          @for (e of entries(); track e.latex) {
            <button type="button" class="entry" [attr.aria-label]="i18n.l(e.label)" [tuiHint]="i18n.l(e.label)" (click)="insert(e)">
              <span ecmsLrnMath aria-hidden="true" [latex]="preview(e)"></span>
            </button>
          }
        </div>
      </div>

      <div class="actions">
        @if (data.editing) {
          <button tuiButton type="button" size="m" appearance="secondary-destructive" class="danger" iconStart="@tui.trash-2" (click)="remove()">{{ 'common.delete' | transloco }}</button>
        }
        <button tuiButton type="button" size="m" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" size="m" appearance="accent" [disabled]="!!problem()" (click)="save()" [attr.data-testid]="TID.editor.math + '-save'">
          {{ (data.editing ? 'common.save' : 'learning.editor.formula.insert') | transloco }}
        </button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnFormulaDialog implements OnDestroy {
  protected readonly ctx = dialogContext<LrnFormulaDialogData, LrnFormulaDialogResult>();
  protected readonly data = this.ctx.data;
  protected readonly i18n = inject(I18nService);
  private readonly doc = inject(DOCUMENT);
  protected readonly TID = LRN_TID;
  protected readonly tabs: Tab[] = ['visual', 'latex', 'chem'];
  protected readonly latexMax = LRN_DOC_LIMITS.latexMax;
  protected readonly ceMax = LRN_DOC_LIMITS.ceMax;

  protected readonly tab = signal<Tab>(this.data.kind === 'chem' ? 'chem' : 'visual');
  protected readonly tabIndex = computed(() => this.tabs.indexOf(this.tab()));
  protected readonly kind = computed<'math' | 'chem'>(() => (this.tab() === 'chem' ? 'chem' : 'math'));
  protected readonly latex = signal(this.data.kind === 'math' ? this.data.source : '');
  protected readonly ce = signal(this.data.kind === 'chem' ? this.data.source : '');
  protected readonly display = signal(this.data.display);
  protected readonly currentSource = computed(() => (this.kind() === 'chem' ? this.ce() : this.latex()));

  private readonly katex = signal<KatexApi | null>(null);
  /** KaTeX's own message for a source it cannot parse (English; shown LTR) */
  private readonly parseError = computed(() => {
    const k = this.katex();
    const src = this.currentSource();
    if (!k || !src.trim()) return null;
    try {
      k.renderToString(this.kind() === 'chem' ? chemLatex(src) : src, { ...lrnKatexOptions(this.display()), throwOnError: true });
      return null;
    } catch (e) {
      return e instanceof Error ? e.message.replace(/^KaTeX parse error:\s*/, '') : String(e);
    }
  });
  protected readonly problem = computed<'empty' | 'too_long' | 'parse' | null>(() =>
    sourceProblem(this.currentSource(), this.kind(), LRN_DOC_LIMITS) ?? (this.parseError() ? 'parse' : null));
  protected readonly problemText = computed(() => {
    const p = this.problem();
    if (!p || p === 'empty') return '';
    return p === 'parse' ? this.i18n.t('learning.editor.formula.parseError', { message: this.parseError() }) : this.i18n.t('learning.editor.formula.tooLong');
  });

  protected readonly groups = computed(() => paletteGroupsFor(this.tab()));
  protected readonly groupKey = signal<string>('algebra');
  protected readonly entries = computed(() => (this.groups().find((g) => g.key === this.groupKey()) ?? this.groups()[0])?.entries ?? []);

  private readonly mfHost = viewChild<ElementRef<HTMLElement>>('mfHost');
  private readonly latexField = viewChild<ElementRef<HTMLTextAreaElement>>('latexField');
  private readonly chemField = viewChild<ElementRef<HTMLInputElement>>('chemField');
  protected readonly mfState = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  private mf: LrnMathfield | null = null;

  constructor() {
    loadKatex(this.doc).then((k) => this.katex.set(k), () => undefined);
    // the group list follows the tab (chemistry only in «كيمياء»)
    effect(() => {
      const keys = this.groups().map((g) => g.key as string);
      if (!keys.includes(this.groupKey())) this.groupKey.set(keys[0] ?? 'algebra');
    });
    // MathLive mounts into the visual tab's host whenever it is shown (the host is recreated per tab switch)
    effect(() => {
      const host = this.mfHost()?.nativeElement;
      if (this.tab() === 'visual' && host) void this.mountMathfield(host);
    });
    afterNextRender(() => this.focusField());
  }

  ngOnDestroy(): void {
    this.hideKeyboard();
  }

  protected setTab(t: Tab): void {
    if (this.mf && this.tab() === 'visual') this.latex.set(this.mf.value);
    this.hideKeyboard();
    this.tab.set(t);
    setTimeout(() => this.focusField());
  }

  private async mountMathfield(host: HTMLElement): Promise<void> {
    if (host.firstChild) return;
    this.mfState.set(this.mf ? 'ready' : 'loading');
    try {
      const mf = this.mf ?? await createMathfield(this.latex(), this.i18n.lang());
      if (!this.mf) {
        mf.setAttribute('aria-label', this.i18n.t('learning.editor.formula.tabs.visual'));
        mf.setAttribute('data-testid', `${LRN_TID.editor.math}-field`);
        mf.addEventListener('input', () => this.latex.set(mf.value));
        this.mf = mf;
      }
      mf.value = this.latex();
      if (this.tab() !== 'visual' || this.mfHost()?.nativeElement !== host) return;
      host.appendChild(mf);
      this.mfState.set('ready');
      // focusing right after mounting drops the first keystrokes (S2): give it a moment
      setTimeout(() => mf.focus(), 300);
    } catch {
      this.mfState.set('failed');
    }
  }

  private focusField(): void {
    if (this.tab() === 'latex') this.latexField()?.nativeElement.focus();
    else if (this.tab() === 'chem') this.chemField()?.nativeElement.focus();
  }

  private keyboard(): { visible: boolean; show(): void; hide(): void } | null {
    return (this.doc.defaultView as unknown as { mathVirtualKeyboard?: { visible: boolean; show(): void; hide(): void } } | null)?.mathVirtualKeyboard ?? null;
  }

  protected toggleKeyboard(): void {
    const kb = this.keyboard();
    if (!kb || !this.mf) return;
    this.mf.focus();
    if (kb.visible) kb.hide();
    else kb.show();
  }

  private hideKeyboard(): void {
    const kb = this.keyboard();
    if (kb?.visible) kb.hide();
  }

  protected preview(e: LrnPaletteEntry): string {
    return entryPreview(e.latex);
  }

  protected insert(e: LrnPaletteEntry): void {
    const t = this.tab();
    if (t === 'visual') {
      if (!this.mf) return;
      this.mf.insert(mathliveInsertText(e.latex, e.kind), { selectionMode: 'placeholder', format: 'latex', focus: true });
      this.latex.set(this.mf.value);
      return;
    }
    const field = t === 'latex' ? this.latexField()?.nativeElement : this.chemField()?.nativeElement;
    const text = t === 'latex' ? this.latex() : this.ce();
    const start = field?.selectionStart ?? text.length;
    const end = field?.selectionEnd ?? text.length;
    const edit = t === 'latex' ? insertEntry(text, start, end, e.latex, e.kind) : insertEntry(text, start, end, chemEntryText(e.latex), 'insert');
    if (t === 'latex') this.latex.set(edit.text);
    else this.ce.set(edit.text);
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(edit.start, edit.end);
    });
  }

  protected remove(): void {
    this.ctx.close({ delete: true });
  }

  protected save(): void {
    if (this.mf && this.tab() === 'visual') this.latex.set(this.mf.value);
    if (this.problem()) return;
    this.ctx.close({ kind: this.kind(), source: this.currentSource().trim(), display: this.display() });
  }
}
