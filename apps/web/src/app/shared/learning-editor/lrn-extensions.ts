/**
 * The TipTap schema of «التعلّم» documents (L-W1; docs/PHASE9-LMS-PLAN.md §7.1–§7.3). It holds exactly the LrnDoc
 * node and mark types (content.ts), so a paste can bring in nothing else: ProseMirror parses pasted HTML against this
 * schema — scripts, styles, iframes, forms, unknown tags and attributes, code, strike-through, colours and fonts vanish;
 * an `<img>` from elsewhere matches no rule (our image node holds a `mediaId`, so pasted / dropped image FILES go
 * through `onImageFiles`: crop, alt text, upload); links keep https only (safeHref); KaTeX / MathML formulas pasted
 * from a web page become formula nodes (their TeX annotation). toLrnDoc() then maps the editor's JSON to the strict
 * LrnDoc (lrn-doc-mapper.ts). Framework-free: the Angular node views come in as options (lrn-editor.ts), so the paste
 * spec runs this exact schema in a real browser without Angular (paste.spec.ts).
 */
import { Extension, Node, mergeAttributes, type AnyExtension, type NodeViewRenderer } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { TextAlign } from '@tiptap/extension-text-align';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { FileHandler } from '@tiptap/extension-file-handler';
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { LRN_LINK_REL, safeHref } from '../learning-content/lrn-render';

/** Image types an upload accepts (the browser decodes and re-encodes them: never SVG). */
export const LRN_IMAGE_INPUT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'] as const;

export interface LrnExtensionOptions {
  /** Angular node views (lrn-editor.ts); absent = renderHTML (the paste spec) */
  nodeViews?: Partial<Record<'inlineMath' | 'blockMath' | 'chem' | 'chemBlock' | 'image' | 'diagram' | 'molecule', NodeViewRenderer>>;
  /** Phase 9b: the callout's tone labels in the editor's language (its visible title; renderHTML's data-label) */
  calloutLabels?: Partial<Record<'note' | 'tip' | 'warning', string>>;
  /** image files pasted or dropped (`pos` = the drop position) */
  onImageFiles?: (files: File[], pos: number | null) => void;
  /** Ctrl/⌘ + M: the equation popover (true = handled) */
  onMathShortcut?: () => boolean;
  /** Enter on a selected formula or image: edit it (true = handled) */
  onEditSelected?: () => boolean;
}

/** The TeX source of a KaTeX / MathML rendering pasted from a web page (its `annotation`), or null. */
export function texAnnotation(el: HTMLElement): string | null {
  const a = el.querySelector('annotation[encoding="application/x-tex"]');
  const tex = a?.textContent?.trim() || (el.tagName.toLowerCase() === 'math' ? el.getAttribute('alttext')?.trim() : '') || '';
  return tex ? tex : null;
}

/**
 * A formula attribute: our own markup's `data-latex` / `data-ce`, else (a page's KaTeX / MathML) the TeX annotation.
 * TipTap applies an attribute's parseHTML over the parse rule's getAttrs, so the annotation is read HERE; the rules'
 * getAttrs only decide whether an element is a formula at all.
 */
const formulaAttr = (name: 'latex' | 'ce') => ({
  [name]: {
    default: '',
    parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? (name === 'latex' ? texAnnotation(el) : null) ?? '',
    renderHTML: (attrs: Record<string, unknown>) => ({ [`data-${name}`]: String(attrs[name] ?? '') }),
  },
});

export const LrnInlineMath = Node.create<LrnExtensionOptions>({
  name: 'inlineMath',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => formulaAttr('latex'),
  parseHTML: () => [
    { tag: 'span[data-lrn="math"]' },
    // a KaTeX rendering pasted from a web page (inline: `.katex` outside `.katex-display`)
    { tag: 'span.katex', getAttrs: (el) => (texAnnotation(el as HTMLElement) ? null : false) },
    { tag: 'math', getAttrs: (el) => ((el as HTMLElement).getAttribute('display') !== 'block' && texAnnotation(el as HTMLElement) ? null : false) },
  ],
  renderHTML: ({ node, HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-lrn': 'math', dir: 'ltr' }), String(node.attrs['latex'] ?? '')],
  renderText: ({ node }) => `$${String(node.attrs['latex'] ?? '')}$`,
  addNodeView() {
    return this.options.nodeViews?.inlineMath ?? null;
  },
});

export const LrnBlockMath = Node.create<LrnExtensionOptions>({
  name: 'blockMath',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => formulaAttr('latex'),
  parseHTML: () => [
    { tag: 'div[data-lrn="math"]' },
    { tag: 'span.katex-display', priority: 60, getAttrs: (el) => (texAnnotation(el as HTMLElement) ? null : false) },
    { tag: 'math[display="block"]', priority: 60, getAttrs: (el) => (texAnnotation(el as HTMLElement) ? null : false) },
  ],
  renderHTML: ({ node, HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-lrn': 'math', dir: 'ltr' }), String(node.attrs['latex'] ?? '')],
  renderText: ({ node }) => `$$${String(node.attrs['latex'] ?? '')}$$`,
  addNodeView() {
    return this.options.nodeViews?.blockMath ?? null;
  },
});

export const LrnChem = Node.create<LrnExtensionOptions>({
  name: 'chem',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => formulaAttr('ce'),
  parseHTML: () => [{ tag: 'span[data-lrn="chem"]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-lrn': 'chem', dir: 'ltr' }), String(node.attrs['ce'] ?? '')],
  renderText: ({ node }) => `\\ce{${String(node.attrs['ce'] ?? '')}}`,
  addNodeView() {
    return this.options.nodeViews?.chem ?? null;
  },
});

export const LrnChemBlock = Node.create<LrnExtensionOptions>({
  name: 'chemBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => formulaAttr('ce'),
  parseHTML: () => [{ tag: 'div[data-lrn="chem"]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-lrn': 'chem', dir: 'ltr' }), String(node.attrs['ce'] ?? '')],
  renderText: ({ node }) => `\\ce{${String(node.attrs['ce'] ?? '')}}`,
  addNodeView() {
    return this.options.nodeViews?.chemBlock ?? null;
  },
});

/**
 * Our image: `{mediaId, alt, width, caption}` (an `lrn_media` image of this center). It parses only its own
 * serialization (`figure[data-lrn="image"]`, a copy inside the editor) — never a foreign `<img src>`.
 */
export const LrnImageNode = Node.create<LrnExtensionOptions>({
  name: 'image',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    mediaId: { default: null, parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-media-id')) || null, renderHTML: (a: Record<string, unknown>) => ({ 'data-media-id': a['mediaId'] }) },
    alt: { default: '', parseHTML: (el: HTMLElement) => el.querySelector('img')?.getAttribute('alt') ?? '', renderHTML: () => ({}) },
    width: {
      default: 'auto',
      parseHTML: (el: HTMLElement) => { const w = el.getAttribute('data-width'); return w === 'auto' || !w ? 'auto' : Number(w); },
      renderHTML: (a: Record<string, unknown>) => ({ 'data-width': String(a['width'] ?? 'auto') }),
    },
    caption: { default: null, parseHTML: (el: HTMLElement) => el.querySelector('figcaption')?.textContent ?? null, renderHTML: () => ({}) },
  }),
  parseHTML: () => [{ tag: 'figure[data-lrn="image"]' }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const img = ['img', { alt: String(node.attrs['alt'] ?? ''), 'data-lrn-media': String(node.attrs['mediaId'] ?? '') }] as const;
    const caption = node.attrs['caption'] ? (['figcaption', {}, String(node.attrs['caption'])] as const) : null;
    return caption
      ? ['figure', mergeAttributes(HTMLAttributes, { 'data-lrn': 'image' }), img, caption]
      : ['figure', mergeAttributes(HTMLAttributes, { 'data-lrn': 'image' }), img];
  },
  renderText: ({ node }) => `[${String(node.attrs['alt'] ?? '')}]`,
  addNodeView() {
    return this.options.nodeViews?.image ?? null;
  },
});

/**
 * A cloze question's blank (P3, L-T; content.ts LrnBlank `{id: b1 … b20}`): an inline atom drawn as the renderer draws
 * it (a line numbered in the document's order by lrn-content.scss's counter). The question editor inserts it
 * («فراغ»: `[blanks]` on ecms-lrn-editor); the API keeps it to a cloze's stem.
 */
export const LrnBlankNode = Node.create<LrnExtensionOptions>({
  name: 'blank',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    id: { default: 'b1', parseHTML: (el: HTMLElement) => el.getAttribute('data-blank-id') ?? 'b1', renderHTML: (a: Record<string, unknown>) => ({ 'data-blank-id': String(a['id'] ?? 'b1') }) },
  }),
  parseHTML: () => [{ tag: 'span[data-lrn="blank"]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-lrn': 'blank', class: 'lrn-blank', contenteditable: 'false' }), ['span', { class: 'lrn-blank-line' }]],
  renderText: () => '____',
});

/* ------------------------------------------------------------------ Phase 9b (depth): callout, diagram, molecule */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      /** wrap the selected blocks in a callout of `tone` */
      setCallout: (tone: 'note' | 'tip' | 'warning') => ReturnType;
      /** lift the selected blocks out of their callout */
      unsetCallout: () => ReturnType;
    };
  }
}

const TONES = ['note', 'tip', 'warning'] as const;
const toneOf = (v: unknown): 'note' | 'tip' | 'warning' => ((TONES as readonly unknown[]).includes(v) ? (v as 'note' | 'tip' | 'warning') : 'note');

/**
 * «ملاحظة» / «نصيحة» / «تنبيه» around ordinary blocks (content.ts LrnCallout; P2). Its content is every block BUT a
 * callout (no callout inside a callout — the schema's rule; a callout met deeper, in a list inside one, is unwrapped by
 * the mapper). The tone's label is a visible title drawn from `data-label` (lrn-editor.scss), never editable text.
 */
export const LrnCalloutNode = Node.create<LrnExtensionOptions>({
  name: 'callout',
  group: 'block',
  content: '(paragraph | heading | bulletList | orderedList | blockquote | horizontalRule | table | blockMath | chemBlock | image | diagram | molecule)+',
  defining: true,
  addAttributes: () => ({
    tone: {
      default: 'note',
      parseHTML: (el: HTMLElement) => toneOf(el.getAttribute('data-tone')),
      renderHTML: (a: Record<string, unknown>) => ({ 'data-tone': toneOf(a['tone']) }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-lrn="callout"]' }],
  renderHTML({ node, HTMLAttributes }) {
    const tone = toneOf(node.attrs['tone']);
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-lrn': 'callout', class: `lrn-callout lrn-callout-${tone}`, 'data-label': this.options.calloutLabels?.[tone] ?? tone,
    }), 0];
  },
  addCommands() {
    return {
      setCallout: (tone) => ({ commands }) => (commands.wrapIn(this.name, { tone })),
      unsetCallout: () => ({ commands }) => commands.lift(this.name),
    };
  },
  addKeyboardShortcuts() {
    return {
      // Enter on an EMPTY last paragraph of a callout leaves it (as a list does): the paragraph moves out after it
      Enter: () => {
        const { $from, empty } = this.editor.state.selection;
        if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size !== 0 || $from.depth < 2) return false;
        const box = $from.node($from.depth - 1);
        if (box.type.name !== this.name || $from.index($from.depth - 1) !== box.childCount - 1 || box.childCount < 2) return false;
        return this.editor.commands.lift(this.name);
      },
    };
  },
});

const intAttr = (name: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => Number(el.getAttribute(`data-${name}`)) || null,
  renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: a[name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] }),
});
const widthAttr = (fallback: 'auto' | 100) => ({
  default: fallback,
  parseHTML: (el: HTMLElement) => { const w = el.getAttribute('data-width'); return w === 'auto' ? 'auto' : Number(w) || fallback; },
  renderHTML: (a: Record<string, unknown>) => ({ 'data-width': String(a['width'] ?? fallback) }),
});
const textAttr = (name: string) => ({
  default: '',
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? '',
  renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: String(a[name] ?? '') }),
});

/**
 * An annotated diagram (content.ts LrnDiagramNode; P3, L-D): `{diagramId, version, alt, width}` — the drawing lives in
 * lrn_diagrams (immutable versions); the node view shows the server's SVG. It parses only its own serialization.
 */
export const LrnDiagramNodeExt = Node.create<LrnExtensionOptions>({
  name: 'diagram',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ diagramId: intAttr('diagram-id'), version: intAttr('version'), alt: textAttr('alt'), width: widthAttr(100) }),
  parseHTML: () => [{ tag: 'figure[data-lrn="diagram"]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['figure', mergeAttributes(HTMLAttributes, { 'data-lrn': 'diagram' }), String(node.attrs['alt'] ?? '')],
  renderText: ({ node }) => `[${String(node.attrs['alt'] ?? '')}]`,
  addNodeView() {
    return this.options.nodeViews?.diagram ?? null;
  },
});

/** A chemical structure (content.ts LrnMoleculeNode; P3, L-D): `{smiles, mediaId, alt, width}` — its SVG is the server's. */
export const LrnMoleculeNodeExt = Node.create<LrnExtensionOptions>({
  name: 'molecule',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ smiles: textAttr('smiles'), mediaId: intAttr('media-id'), alt: textAttr('alt'), width: widthAttr('auto') }),
  parseHTML: () => [{ tag: 'figure[data-lrn="molecule"]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['figure', mergeAttributes(HTMLAttributes, { 'data-lrn': 'molecule' }), String(node.attrs['alt'] ?? '')],
  renderText: ({ node }) => `[${String(node.attrs['alt'] ?? '')}]`,
  addNodeView() {
    return this.options.nodeViews?.molecule ?? null;
  },
});

/** A fragment with every link mark rebuilt from its href alone (our target / rel defaults; a paste's own are dropped). */
function linksHrefOnly(fragment: Fragment): Fragment {
  const nodes: PmNode[] = [];
  fragment.forEach((n) => {
    if (n.isText) {
      nodes.push(n.mark(n.marks.map((m) => (m.type.name === 'link' ? m.type.create({ href: m.attrs['href'] }) : m))));
    } else {
      nodes.push(n.copy(linksHrefOnly(n.content)));
    }
  });
  return Fragment.from(nodes);
}

/** Pasted content passes through linksHrefOnly (a pasted `target="_self" rel="opener"` never lives in the editor). */
const LrnPasteRules = Extension.create({
  name: 'lrnPasteRules',
  addProseMirrorPlugins: () => [
    new Plugin({ props: { transformPasted: (slice) => new Slice(linksHrefOnly(slice.content), slice.openStart, slice.openEnd) } }),
  ],
});

/** v1 tables: a cell holds paragraphs only (no lists, no images inside a cell) — the LrnDoc rule, kept by the schema. */
const LrnTableCell = TableCell.extend({ content: 'paragraph+' });
const LrnTableHeader = TableHeader.extend({ content: 'paragraph+' });

/** The editor's whole extension list. */
export function lrnExtensions(o: LrnExtensionOptions = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      code: false,
      codeBlock: false,
      strike: false,
      heading: { levels: [2, 3, 4] },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: 'https',
        protocols: [],
        isAllowedUri: (url) => !!safeHref(url),
        shouldAutoLink: (url) => !!safeHref(url),
        HTMLAttributes: { rel: LRN_LINK_REL, target: '_blank', class: null },
      },
    }),
    Subscript,
    Superscript,
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['start', 'center', 'end'], defaultAlignment: null }),
    Table.configure({ resizable: false, allowTableNodeSelection: false }),
    TableRow,
    LrnTableHeader,
    LrnTableCell,
    LrnInlineMath.configure(o),
    LrnBlockMath.configure(o),
    LrnChem.configure(o),
    LrnChemBlock.configure(o),
    LrnImageNode.configure(o),
    LrnBlankNode.configure(o),
    LrnCalloutNode.configure(o),
    LrnDiagramNodeExt.configure(o),
    LrnMoleculeNodeExt.configure(o),
    FileHandler.configure({
      allowedMimeTypes: [...LRN_IMAGE_INPUT_TYPES],
      onPaste: (_editor, files) => o.onImageFiles?.(files, null),
      onDrop: (_editor, files, pos) => o.onImageFiles?.(files, pos),
    }),
    LrnPasteRules,
    Extension.create({
      name: 'lrnShortcuts',
      priority: 1000,
      addKeyboardShortcuts: () => ({
        'Mod-m': () => o.onMathShortcut?.() ?? false,
        Enter: () => o.onEditSelected?.() ?? false,
      }),
    }),
  ];
}
