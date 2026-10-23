import {
  ChangeDetectionStrategy, Component, DestroyRef, Injector, ViewEncapsulation, computed, effect, forwardRef, inject, input, model, signal,
  untracked, type Signal,
} from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { AngularNodeViewRenderer, TiptapEditorDirective } from 'ngx-tiptap';
import { LRN_TID, checkLrnDoc, type LrnContentIssue, type LrnDoc, type LrnDocKind, type LrnDocMedia } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { imageSources } from '../learning-content/lrn-render';
import { LrnFormulaDialog, type LrnFormulaDialogData, type LrnFormulaDialogResult } from './formula.dialog';
import { LrnImageDialog, type LrnImageDialogData, type LrnImageDialogResult } from './image.dialog';
import { LrnLinkDialog, type LrnLinkDialogData, type LrnLinkDialogResult } from './link.dialog';
import type { LrnDiagramAttrs, LrnDiagramDialogData, LrnDiagramDialogResult } from './diagram/diagram-types';
import { LrnEditorBridge, type LrnImageAttrs } from './lrn-editor-bridge';
import type { LrnMoleculeAttrs, LrnMoleculeDialogData, LrnMoleculeDialogResult } from './molecule/molecule-types';
import { LrnEditorMedia } from './lrn-editor-media';
import { canonicalDocJson, fromLrnDoc, lrnEditorNodesFor, toLrnDoc } from './lrn-doc-mapper';
import { lrnExtensions } from './lrn-extensions';
import { LrnDiagramNodeView, LrnFormulaNodeView, LrnImageNodeView, LrnMoleculeNodeView } from './node-views';

const FORMULA_TYPES = ['inlineMath', 'blockMath', 'chem', 'chemBlock'];

const CALLOUT_TONES = ['note', 'tip', 'warning'] as const;
let nextId = 0;

interface ToolButton {
  key: string;
  icon: string;
  /** the `learning.editor.tools.*` key */
  label: string;
  /** a toggle (aria-pressed) */
  active?: () => boolean;
  run: () => void;
  flip?: boolean;
}

/**
 * `<ecms-lrn-editor [(value)] [kind] [label] [docMedia]>` — the «التعلّم» content editor (L-W1; docs/PHASE9-LMS-PLAN.md
 * §7): TipTap 3 through ngx-tiptap (zoneless; S1), the schema of lrn-extensions.ts, the value a strict LrnDoc
 * (toLrnDoc / fromLrnDoc). The toolbar: bold, italic, underline, sub / superscript, link, headings, lists, quote, rule,
 * table (+ row / column tools inside one), alignment (start / centre / end), the paragraph's direction, formulas
 * («معادلة», Ctrl/⌘ + M), chemistry, images (crop → alt text → upload), undo / redo. `toolbar="compact"` (a choice, a
 * short answer) keeps the inline tools and formulas only. Formulas and images are node views that open their dialog
 * on click or Enter. RTL first: every block finds its own direction (`dir="auto"`), formulas are LTR islands.
 * STAFF-ONLY and lazy: pages import it inside their own chunk; the portal never does (learning-bundle.spec.ts).
 */
@Component({
  selector: 'ecms-lrn-editor',
  imports: [TiptapEditorDirective, TranslocoPipe, TuiButton, TuiHint],
  providers: [
    provideTranslocoScope('learning'),
    // the page's LrnEditorMedia when it provides one (a question's stem, choices and preview share their images), else its own
    { provide: LrnEditorMedia, useFactory: () => inject(LrnEditorMedia, { skipSelf: true, optional: true }) ?? new LrnEditorMedia() },
    { provide: LrnEditorBridge, useExisting: forwardRef(() => LrnEditor) },
  ],
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['../learning-content/lrn-content.scss', './lrn-editor.scss'],
  host: { class: 'lrn-editor', '[class.lrn-editor-compact]': 'toolbar() === "compact"', '[class.lrn-editor-readonly]': 'readonly()' },
  template: `
    <div class="lrn-editor-frame" [class.lrn-editor-focused]="focused()" [attr.data-testid]="testId() ?? TID.editor.root">
      @if (!readonly()) {
        <div class="lrn-toolbar" role="toolbar" [attr.aria-label]="'learning.editor.toolbar' | transloco" [attr.aria-controls]="surfaceId">
          @for (group of groups(); track $index; let last = $last) {
            @for (b of group; track b.key) {
              <button tuiIconButton type="button" size="s" appearance="flat" [iconStart]="b.icon" [class.rtl-flip]="b.flip"
                      [class.lrn-tool-on]="b.active?.()" [attr.aria-pressed]="b.active ? b.active() : null"
                      [tuiHint]="('learning.editor.tools.' + b.label) | transloco" [attr.data-testid]="TID.editor.root + '-tool-' + b.key"
                      (mousedown)="$event.preventDefault()" (click)="b.run()">{{ ('learning.editor.tools.' + b.label) | transloco }}</button>
            }
            @if (!last) { <span class="lrn-tool-sep" aria-hidden="true"></span> }
          }
        </div>
        @if (inCallout()) {
          <div class="lrn-toolbar lrn-callout-tools" role="toolbar" [attr.aria-label]="'learning.editor.callout.tools' | transloco">
            @for (b of calloutTools(); track b.key) {
              <button tuiButton type="button" size="xs" [appearance]="b.active?.() ? 'primary' : 'secondary'" [iconStart]="b.icon" (mousedown)="$event.preventDefault()" (click)="b.run()"
                      [attr.aria-pressed]="b.active ? b.active() : null" [attr.data-testid]="TID.editor.root + '-tool-' + b.key">{{ ('learning.editor.' + b.label) | transloco }}</button>
            }
          </div>
        }
        @if (inTable()) {
          <div class="lrn-toolbar lrn-table-tools" role="toolbar" [attr.aria-label]="'learning.editor.tableTools' | transloco">
            @for (b of tableTools; track b.key) {
              <button tuiButton type="button" size="xs" appearance="secondary" [iconStart]="b.icon" (mousedown)="$event.preventDefault()" (click)="b.run()"
                      [attr.data-testid]="TID.editor.root + '-tool-' + b.key">{{ ('learning.editor.tools.' + b.label) | transloco }}</button>
            }
          </div>
        }
      }
      <div class="lrn-editor-body">
        <div tiptap [editor]="editor" class="lrn-editor-host"></div>
        @if (empty() && placeholder()) { <div class="lrn-editor-placeholder" aria-hidden="true">{{ placeholder() }}</div> }
      </div>
      @if (notice()) { <p class="lrn-editor-notice" role="status">{{ notice() }}</p> }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnEditor extends LrnEditorBridge {
  /** the document (two-way); null = empty */
  readonly value = model<LrnDoc | null>(null);
  /** which limits apply (LRN_DOC_LIMITS.bytes) */
  readonly kind = input<LrnDocKind>('lessonBody');
  /** the editing area's accessible name («نص الدرس», «نص السؤال», …) */
  readonly label = input('');
  readonly placeholder = input('');
  /** the DTO's docMedia (the document's images) */
  readonly docMedia = input<LrnDocMedia | null>(null);
  readonly toolbar = input<'full' | 'compact'>('full');
  readonly readonly = input(false);
  readonly testId = input<string | null>(null);
  /** P3 (L-T): a cloze question's stem — the toolbar's «فراغ» inserts a blank (b1 … b20, the lowest free id) */
  readonly blanks = input(false);

  protected readonly TID = LRN_TID;
  private readonly injector = inject(Injector);
  private readonly i18n = inject(I18nService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly media = inject(LrnEditorMedia);
  protected readonly surfaceId = `lrn-editor-${++nextId}`;
  private readonly surfaceAttrs = { class: 'lrn-content lrn-editor-surface', id: this.surfaceId, 'aria-multiline': 'true' };

  /** bumped on every transaction: the toolbar's states read it */
  private readonly tick = signal(0);
  protected readonly focused = signal(false);
  protected readonly notice = signal('');
  private lastJson = 'null';
  private pasted = false;

  readonly editor: Editor = new Editor({
    textDirection: 'auto',
    extensions: lrnExtensions({
      nodeViews: {
        inlineMath: AngularNodeViewRenderer(LrnFormulaNodeView, { injector: this.injector }),
        blockMath: AngularNodeViewRenderer(LrnFormulaNodeView, { injector: this.injector }),
        chem: AngularNodeViewRenderer(LrnFormulaNodeView, { injector: this.injector }),
        chemBlock: AngularNodeViewRenderer(LrnFormulaNodeView, { injector: this.injector }),
        image: AngularNodeViewRenderer(LrnImageNodeView, { injector: this.injector }),
        diagram: AngularNodeViewRenderer(LrnDiagramNodeView, { injector: this.injector }),
        molecule: AngularNodeViewRenderer(LrnMoleculeNodeView, { injector: this.injector }),
      },
      calloutLabels: {
        note: this.i18n.t('learning.editor.callout.note'), tip: this.i18n.t('learning.editor.callout.tip'), warning: this.i18n.t('learning.editor.callout.warning'),
      },
      onImageFiles: (files, pos) => void this.insertImage(files[0] ?? null, pos),
      onMathShortcut: () => {
        void this.insertFormula('math');
        return true;
      },
      onEditSelected: () => this.editSelected(),
    }),
    editorProps: { attributes: { ...this.surfaceAttrs } },
    onTransaction: () => this.tick.update((n) => n + 1),
    onFocus: () => this.focused.set(true),
    onBlur: () => this.focused.set(false),
    onUpdate: ({ editor }) => this.emit(editor),
    onPaste: () => {
      this.pasted = true;
    },
  });

  /** The document's problems against its limits now (the API's check adds KaTeX and the images). */
  readonly issues: Signal<LrnContentIssue[]> = computed(() => {
    const v = this.value();
    if (!v) return [];
    const c = checkLrnDoc(v, this.kind(), { nodes: lrnEditorNodesFor(this.kind()) });
    return c.ok ? [] : c.issues;
  });

  protected readonly empty = computed(() => (this.tick(), this.editor.isEmpty));
  protected readonly inTable = computed(() => (this.tick(), this.editor.isActive('table')));
  protected readonly inCallout = computed(() => (this.tick(), this.editor.isActive('callout')));

  private readonly is = (name: string, attrs?: Record<string, unknown>) => (): boolean => (this.tick(), this.editor.isActive(name, attrs));
  private readonly chain = () => this.editor.chain().focus();

  private readonly inlineTools: ToolButton[] = [
    { key: 'bold', icon: '@tui.bold', label: 'bold', active: this.is('bold'), run: () => this.chain().toggleBold().run() },
    { key: 'italic', icon: '@tui.italic', label: 'italic', active: this.is('italic'), run: () => this.chain().toggleItalic().run() },
    { key: 'underline', icon: '@tui.underline', label: 'underline', active: this.is('underline'), run: () => this.chain().toggleUnderline().run() },
    { key: 'subscript', icon: '@tui.subscript', label: 'subscript', active: this.is('subscript'), run: () => this.chain().toggleSubscript().run() },
    { key: 'superscript', icon: '@tui.superscript', label: 'superscript', active: this.is('superscript'), run: () => this.chain().toggleSuperscript().run() },
  ];
  private readonly formulaTools: ToolButton[] = [
    { key: 'math', icon: '@tui.sigma', label: 'math', run: () => void this.insertFormula('math') },
    { key: 'chem', icon: '@tui.flask-conical', label: 'chem', run: () => void this.insertFormula('chem') },
    { key: 'image', icon: '@tui.image-plus', label: 'image', run: () => void this.insertImage(null, null) },
    { key: 'diagram', icon: '@tui.pen-tool', label: 'diagram', run: () => void this.openDiagram(null) },
    { key: 'molecule', icon: '@tui.hexagon', label: 'molecule', run: () => void this.openMolecule(null) },
  ];
  private readonly blankTools: ToolButton[] = [{ key: 'blank', icon: '@tui.rectangle-ellipsis', label: 'blank', run: () => this.insertBlank() }];
  protected readonly groups = computed<ToolButton[][]>(() => {
    const extra = this.blanks() ? [this.blankTools] : [];
    if (this.toolbar() === 'compact') return [this.inlineTools, this.formulaTools, ...extra];
    return [
      [...this.inlineTools, { key: 'link', icon: '@tui.link', label: 'link', active: this.is('link'), run: () => void this.editLink() }],
      [
        { key: 'h2', icon: '@tui.heading-2', label: 'h2', active: this.is('heading', { level: 2 }), run: () => this.chain().toggleHeading({ level: 2 }).run() },
        { key: 'h3', icon: '@tui.heading-3', label: 'h3', active: this.is('heading', { level: 3 }), run: () => this.chain().toggleHeading({ level: 3 }).run() },
        { key: 'h4', icon: '@tui.heading-4', label: 'h4', active: this.is('heading', { level: 4 }), run: () => this.chain().toggleHeading({ level: 4 }).run() },
        { key: 'bulletList', icon: '@tui.list', label: 'bulletList', active: this.is('bulletList'), run: () => this.chain().toggleBulletList().run(), flip: true },
        { key: 'orderedList', icon: '@tui.list-ordered', label: 'orderedList', active: this.is('orderedList'), run: () => this.chain().toggleOrderedList().run(), flip: true },
        { key: 'blockquote', icon: '@tui.text-quote', label: 'blockquote', active: this.is('blockquote'), run: () => this.chain().toggleBlockquote().run(), flip: true },
        { key: 'hr', icon: '@tui.minus', label: 'hr', run: () => this.chain().setHorizontalRule().run() },
        { key: 'table', icon: '@tui.table', label: 'table', run: () => this.chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
        { key: 'callout', icon: '@tui.message-square-text', label: 'callout', active: this.is('callout'), run: () => this.toggleCallout() },
      ],
      [
        { key: 'alignStart', icon: '@tui.text-align-start', label: 'alignStart', active: this.is('paragraph', { textAlign: 'start' }), run: () => this.align('start'), flip: true },
        { key: 'alignCenter', icon: '@tui.text-align-center', label: 'alignCenter', active: this.is('paragraph', { textAlign: 'center' }), run: () => this.align('center') },
        { key: 'alignEnd', icon: '@tui.text-align-end', label: 'alignEnd', active: this.is('paragraph', { textAlign: 'end' }), run: () => this.align('end'), flip: true },
        { key: 'dir', icon: this.dirIcon(), label: `dir.${this.dir()}`, run: () => this.cycleDir() },
      ],
      this.formulaTools,
      ...extra,
      [
        { key: 'undo', icon: '@tui.undo-2', label: 'undo', run: () => this.chain().undo().run(), flip: true },
        { key: 'redo', icon: '@tui.redo-2', label: 'redo', run: () => this.chain().redo().run(), flip: true },
      ],
    ];
  });

  /** inside a callout: its tone (one of three, pressed) and «إزالة الإطار» */
  protected readonly calloutTools = computed<ToolButton[]>(() => [
    ...CALLOUT_TONES.map((tone) => ({
      key: `callout-${tone}`, icon: { note: '@tui.info', tip: '@tui.lightbulb', warning: '@tui.triangle-alert' }[tone], label: `callout.${tone}`,
      active: this.is('callout', { tone }), run: () => this.chain().updateAttributes('callout', { tone }).run(),
    })),
    { key: 'callout-remove', icon: '@tui.square-dashed', label: 'callout.remove', run: () => this.chain().unsetCallout().run() },
  ]);

  protected readonly tableTools: ToolButton[] = [
    { key: 'rowAfter', icon: '@tui.between-horizontal-end', label: 'rowAfter', run: () => this.chain().addRowAfter().run() },
    { key: 'colAfter', icon: '@tui.between-vertical-end', label: 'colAfter', run: () => this.chain().addColumnAfter().run() },
    { key: 'headerRow', icon: '@tui.rows-3', label: 'headerRow', run: () => this.chain().toggleHeaderRow().run() },
    { key: 'deleteRow', icon: '@tui.trash-2', label: 'deleteRow', run: () => this.chain().deleteRow().run() },
    { key: 'deleteCol', icon: '@tui.trash-2', label: 'deleteCol', run: () => this.chain().deleteColumn().run() },
    { key: 'deleteTable', icon: '@tui.trash-2', label: 'deleteTable', run: () => this.chain().deleteTable().run() },
  ];

  constructor() {
    super();
    // the page's value → the editor (only when it differs from what the editor itself emitted — compared as canonical
    // JSON: a save answers the same document with jsonb's key order, which must not reset the content and the cursor)
    effect(() => {
      const v = this.value();
      const json = canonicalDocJson(v ?? null);
      if (json === this.lastJson) return;
      untracked(() => {
        this.lastJson = json;
        this.editor.commands.setContent(fromLrnDoc(v), { emitUpdate: false });
      });
    });
    effect(() => this.media.remember(this.docMedia()));
    effect(() => this.editor.setEditable(!this.readonly(), false));
    // the surface's accessible name (setOptions is safe before the directive mounts the view)
    effect(() => {
      const label = this.label() || this.i18n.t('learning.editor.label');
      untracked(() => this.editor.setOptions({ editorProps: { ...this.editor.options.editorProps, attributes: { ...this.surfaceAttrs, 'aria-label': label } } }));
    });
    inject(DestroyRef).onDestroy(() => this.editor.destroy());
  }

  private emit(editor: Editor): void {
    const report: string[] = [];
    const doc = toLrnDoc(editor.getJSON(), report);
    const json = canonicalDocJson(doc);
    if (this.pasted) {
      this.pasted = false;
      this.notice.set(report.length ? this.i18n.t('learning.editor.pasteCleaned') : '');
    }
    if (json === this.lastJson) return;
    this.lastJson = json;
    this.value.set(doc);
  }

  /* ------------------------------------------------------------------ alignment and direction */

  private align(a: 'start' | 'center' | 'end'): void {
    if (this.editor.isActive('paragraph', { textAlign: a }) || this.editor.isActive('heading', { textAlign: a })) this.chain().unsetTextAlign().run();
    else this.chain().setTextAlign(a).run();
  }

  private dir(): 'auto' | 'rtl' | 'ltr' {
    this.tick();
    const { $from } = this.editor.state.selection;
    const d = $from.parent.attrs['dir'];
    return d === 'rtl' || d === 'ltr' ? d : 'auto';
  }

  private dirIcon(): string {
    const d = this.dir();
    return d === 'rtl' ? '@tui.pilcrow-left' : d === 'ltr' ? '@tui.pilcrow-right' : '@tui.languages';
  }

  private cycleDir(): void {
    const next = { auto: 'rtl', rtl: 'ltr', ltr: 'auto' } as const;
    this.chain().setTextDirection(next[this.dir()]).run();
  }

  /* ------------------------------------------------------------------ links */

  private async editLink(): Promise<void> {
    const href = (this.editor.getAttributes('link')['href'] as string | undefined) ?? null;
    const r = await this.dialogs.open<LrnLinkDialogResult, LrnLinkDialogData>(LrnLinkDialog, {
      data: { href }, label: this.i18n.t('learning.editor.link.title'), size: 's', injector: this.injector,
    });
    if (r === null) return void this.editor.commands.focus();
    if (r === '') this.chain().extendMarkRange('link').unsetLink().run();
    else if (this.editor.state.selection.empty && !href) this.chain().insertContent({ type: 'text', text: r, marks: [{ type: 'link', attrs: { href: r } }] }).run();
    else this.chain().extendMarkRange('link').setLink({ href: r }).run();
  }

  /* ------------------------------------------------------------------ formulas */

  /** A cloze's blank at the cursor: the lowest free id of b1 … b20 (none past twenty). */
  private insertBlank(): void {
    const used = new Set<string>();
    this.editor.state.doc.descendants((n) => {
      if (n.type.name === 'blank') used.add(String(n.attrs['id']));
    });
    const id = Array.from({ length: 20 }, (_, i) => `b${i + 1}`).find((b) => !used.has(b));
    if (id) this.chain().insertContent({ type: 'blank', attrs: { id } }).run();
  }

  private async insertFormula(kind: 'math' | 'chem'): Promise<void> {
    const { from, to, empty } = this.editor.state.selection;
    const selected = empty ? '' : this.editor.state.doc.textBetween(from, to, ' ');
    const r = await this.openFormula({ kind, source: selected.length <= 200 ? selected : '', display: false, editing: false });
    if (!r || 'delete' in r) return void this.editor.commands.focus();
    this.chain().insertContentAt({ from, to }, this.formulaNode(r)).run();
  }

  override editFormula(pos: number): void {
    const node = this.editor.state.doc.nodeAt(pos);
    if (!node || !FORMULA_TYPES.includes(node.type.name)) return;
    const chem = node.type.name.startsWith('chem');
    void this.openFormula({
      kind: chem ? 'chem' : 'math',
      source: String(node.attrs[chem ? 'ce' : 'latex'] ?? ''),
      display: node.type.name === 'blockMath' || node.type.name === 'chemBlock',
      editing: true,
    }).then((r) => {
      if (!r) return void this.editor.commands.focus();
      const range = { from: pos, to: pos + node.nodeSize };
      if ('delete' in r) this.chain().deleteRange(range).run();
      else this.chain().insertContentAt(range, this.formulaNode(r)).run();
    });
  }

  private openFormula(data: LrnFormulaDialogData): Promise<LrnFormulaDialogResult | null> {
    const title = `learning.editor.formula.${data.editing ? 'editTitle' : 'newTitle'}`;
    return this.dialogs.open<LrnFormulaDialogResult, LrnFormulaDialogData>(LrnFormulaDialog, {
      data, label: this.i18n.t(title), size: 'm', injector: this.injector,
    });
  }

  private formulaNode(r: { kind: 'math' | 'chem'; source: string; display: boolean }): { type: string; attrs: Record<string, string> } {
    if (r.kind === 'chem') return { type: r.display ? 'chemBlock' : 'chem', attrs: { ce: r.source } };
    return { type: r.display ? 'blockMath' : 'inlineMath', attrs: { latex: r.source } };
  }

  private editSelected(): boolean {
    const sel = this.editor.state.selection;
    if (!(sel instanceof NodeSelection)) return false;
    if (FORMULA_TYPES.includes(sel.node.type.name)) this.editFormula(sel.from);
    else if (sel.node.type.name === 'image') this.editImage(sel.from);
    else if (sel.node.type.name === 'diagram') this.editDiagram(sel.from);
    else if (sel.node.type.name === 'molecule') this.editMolecule(sel.from);
    else return false;
    return true;
  }

  /* ------------------------------------------------------------------ Phase 9b (depth): callout, diagram, molecule */

  /** «إطار ملاحظة»: wrap the selection in a note callout, or lift it out of the one it is in. */
  private toggleCallout(): void {
    if (this.editor.isActive('callout')) this.chain().unsetCallout().run();
    else this.chain().setCallout('note').run();
  }

  /**
   * Where a new block goes: after a selected node (a picture, a diagram, a formula); in place of the empty paragraph the
   * cursor is in (exactly that range: ProseMirror's fitting would otherwise slip the block into the callout or list just
   * before it); else at the cursor (splitting its paragraph).
   */
  private insertAt(): number | { from: number; to: number } {
    const sel = this.editor.state.selection;
    if (sel instanceof NodeSelection) return sel.to;
    const { $from } = sel;
    if (sel.empty && $from.depth >= 1 && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0) return { from: $from.before(), to: $from.after() };
    return sel.from;
  }

  /** The diagram editor (its own lazy chunk: perfect-freehand and the canvas load on first use). */
  private async openDiagram(pos: number | null): Promise<void> {
    const node = pos === null ? null : this.editor.state.doc.nodeAt(pos);
    const attrs = node?.type.name === 'diagram' ? (node.attrs as LrnDiagramAttrs) : null;
    const { LrnDiagramDialog } = await import('./diagram/diagram.dialog');
    const r = await this.dialogs.open<LrnDiagramDialogResult, LrnDiagramDialogData>(LrnDiagramDialog, {
      data: { attrs: attrs ? { ...attrs } : null, media: this.media }, label: this.i18n.t(`learning.editor.diagram.${attrs ? 'editTitle' : 'newTitle'}`),
      size: 'l', injector: this.injector,
    });
    if (!r) return void this.editor.commands.focus();
    if (pos !== null && node) {
      if ('delete' in r) this.chain().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
      else this.chain().setNodeSelection(pos).updateAttributes('diagram', { ...r.attrs }).run();
    } else if (!('delete' in r)) {
      this.chain().insertContentAt(this.insertAt(), { type: 'diagram', attrs: { ...r.attrs } }).run();
    }
  }

  override editDiagram(pos: number): void {
    void this.openDiagram(pos);
  }

  /** «صيغة بنائية»: OpenChemLib's editor or a SMILES (its own lazy chunk), the server's drawing. */
  private async openMolecule(pos: number | null): Promise<void> {
    const node = pos === null ? null : this.editor.state.doc.nodeAt(pos);
    const attrs = node?.type.name === 'molecule' ? (node.attrs as LrnMoleculeAttrs) : null;
    const { LrnMoleculeDialog } = await import('./molecule/molecule.dialog');
    const r = await this.dialogs.open<LrnMoleculeDialogResult, LrnMoleculeDialogData>(LrnMoleculeDialog, {
      data: { attrs: attrs ? { ...attrs } : null, media: this.media }, label: this.i18n.t(`learning.editor.molecule.${attrs ? 'editTitle' : 'newTitle'}`),
      size: 'l', injector: this.injector,
    });
    if (!r) return void this.editor.commands.focus();
    if (pos !== null && node) {
      if ('delete' in r) this.chain().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
      else this.chain().setNodeSelection(pos).updateAttributes('molecule', { ...r.attrs }).run();
    } else if (!('delete' in r)) {
      this.chain().insertContentAt(this.insertAt(), { type: 'molecule', attrs: { ...r.attrs } }).run();
    }
  }

  override editMolecule(pos: number): void {
    void this.openMolecule(pos);
  }

  override diagramFiles(diagramId: number | null, version: number | null): Signal<{ w: number; path: string }[] | null> {
    return this.media.diagram(diagramId, version);
  }

  /* ------------------------------------------------------------------ images */

  private async insertImage(file: File | null, pos: number | null): Promise<void> {
    const at = pos ?? this.editor.state.selection.from;
    const r = await this.dialogs.open<LrnImageDialogResult, LrnImageDialogData>(LrnImageDialog, {
      data: { file, attrs: null, previewSrc: null, media: this.media }, label: this.i18n.t('learning.editor.image.newTitle'), size: 'm', injector: this.injector,
    });
    if (!r || 'delete' in r) return void this.editor.commands.focus();
    this.chain().insertContentAt(at, { type: 'image', attrs: { ...r.attrs } }).run();
  }

  override editImage(pos: number): void {
    const node = this.editor.state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'image') return;
    const attrs = node.attrs as LrnImageAttrs;
    const variants = attrs.mediaId ? this.media.variants(attrs.mediaId)() : null;
    const previewSrc = attrs.mediaId && variants ? (imageSources(attrs.mediaId, 'auto', { [attrs.mediaId]: variants })?.src ?? null) : null;
    void this.dialogs.open<LrnImageDialogResult, LrnImageDialogData>(LrnImageDialog, {
      data: { file: null, attrs: { ...attrs }, previewSrc, media: this.media }, label: this.i18n.t('learning.editor.image.editTitle'), size: 'm', injector: this.injector,
    }).then((r) => {
      if (!r) return void this.editor.commands.focus();
      if ('delete' in r) this.chain().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
      else this.chain().setNodeSelection(pos).updateAttributes('image', { ...r.attrs }).run();
    });
  }

  /* ------------------------------------------------------------------ the bridge for the node views */

  override imageVariants(mediaId: number | null): Signal<{ w: number; path: string }[] | null> {
    return this.media.variants(mediaId);
  }

  override text(key: string, params?: Record<string, unknown>): string {
    return this.i18n.t(key, params);
  }

  /** Every image the document references, with its variants (pages keep it to render previews of a fresh upload). */
  readonly knownMedia: Signal<LrnDocMedia> = this.media.all;
}
