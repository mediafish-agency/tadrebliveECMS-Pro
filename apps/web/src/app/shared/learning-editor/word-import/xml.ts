/**
 * A small, bounded XML parser for the Word import (L-Q2; docs/PHASE9-LMS-PLAN.md §8.8). Pure TS, no DOM: the import runs
 * in a lazy browser chunk and its specs run under node (no DOMParser there).
 *
 * - Output: an element tree `{name, attrs, children}`; names keep their prefix (`w:p`, `m:f`); text children are plain
 *   strings (adjacent text and CDATA merged), entities decoded (`&amp; &lt; &gt; &quot; &apos; &#n; &#xh;`; an unknown
 *   named entity stays as written).
 * - Comments, `<?xml …?>` and processing instructions are skipped. A DOCTYPE is REFUSED (no entity expansion, no
 *   external fetch: an XML bomb or an XXE cannot start).
 * - Bounded: input over XML_LIMITS.maxChars or nesting deeper than XML_LIMITS.maxDepth throws an XmlError.
 * - Optional prefix canonicalization (`canonical`: namespace URI → prefix): a part that binds the WordprocessingML
 *   namespace to another prefix (or as the default namespace) is read with the usual `w:` / `m:` / `r:` names.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlError';
  }
}

export const XML_LIMITS = {
  /** characters of one XML part (≈ 20 MB) */
  maxChars: 20 * 1024 * 1024,
  maxDepth: 256,
} as const;

export interface XmlParseOptions {
  /** namespace URI → the prefix its elements and attributes get ('' = no prefix) */
  canonical?: Readonly<Record<string, string>>;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decode the five XML entities and character references (an unknown named entity is kept as written). */
export function decodeEntities(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,8}|#[0-9]{1,10}|[A-Za-z][A-Za-z0-9]{0,31});/g, (whole, ref: string) => {
    if (ref.charCodeAt(0) === 35 /* # */) {
      const cp = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
      return String.fromCodePoint(cp);
    }
    return NAMED_ENTITIES[ref] ?? whole;
  });
}

const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13;
/** a character that ends a tag or attribute name */
const isNameEnd = (c: number): boolean => isSpace(c) || c === 47 /* / */ || c === 62 /* > */ || c === 61 /* = */;

type NsMap = Readonly<Record<string, string>>;

/** Parse one XML document; returns its root element. Throws XmlError on malformed input, a DOCTYPE or a limit. */
export function parseXml(src: string, opts: XmlParseOptions = {}): XmlElement {
  if (src.length > XML_LIMITS.maxChars) throw new XmlError('xml_too_large');
  const canonical = opts.canonical;
  const n = src.length;
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  const doc: XmlElement = { name: '#document', attrs: {}, children: [] };
  const stack: XmlElement[] = [doc];
  /** the in-scope namespace bindings per open element (canonicalization only) */
  const nsStack: NsMap[] = [{}];
  let rootSeen = false;

  const pushText = (raw: string, decode: boolean): void => {
    if (!raw) return;
    let t = raw.indexOf('\r') >= 0 ? raw.replace(/\r\n?/g, '\n') : raw;
    if (decode) t = decodeEntities(t);
    const parent = stack[stack.length - 1]!;
    if (parent === doc) {
      if (t.trim()) throw new XmlError('text outside the root element');
      return;
    }
    const last = parent.children[parent.children.length - 1];
    if (typeof last === 'string') parent.children[parent.children.length - 1] = last + t;
    else parent.children.push(t);
  };

  const rename = (name: string, ns: NsMap, isAttr: boolean): string => {
    if (!canonical) return name;
    const colon = name.indexOf(':');
    const prefix = colon < 0 ? '' : name.slice(0, colon);
    if (prefix === 'xmlns' || name === 'xmlns' || prefix === 'xml') return name;
    // an unprefixed attribute has no namespace
    if (isAttr && colon < 0) return name;
    const uri = ns[prefix];
    if (uri === undefined) return name;
    const want = canonical[uri];
    if (want === undefined) return name;
    const local = colon < 0 ? name : name.slice(colon + 1);
    return want ? `${want}:${local}` : local;
  };

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      pushText(src.slice(i), true);
      break;
    }
    if (lt > i) pushText(src.slice(i, lt), true);
    const c1 = src.charCodeAt(lt + 1);
    if (c1 === 33 /* ! */) {
      if (src.startsWith('<!--', lt)) {
        const e = src.indexOf('-->', lt + 4);
        if (e < 0) throw new XmlError('unclosed comment');
        i = e + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', lt)) {
        const e = src.indexOf(']]>', lt + 9);
        if (e < 0) throw new XmlError('unclosed CDATA');
        pushText(src.slice(lt + 9, e), false);
        i = e + 3;
        continue;
      }
      if (/^<!DOCTYPE/i.test(src.slice(lt, lt + 9))) throw new XmlError('doctype_refused');
      throw new XmlError('malformed markup declaration');
    }
    if (c1 === 63 /* ? */) {
      const e = src.indexOf('?>', lt + 2);
      if (e < 0) throw new XmlError('unclosed processing instruction');
      i = e + 2;
      continue;
    }
    if (c1 === 47 /* / */) {
      const e = src.indexOf('>', lt + 2);
      if (e < 0) throw new XmlError('unclosed end tag');
      const rawName = src.slice(lt + 2, e).trim();
      const open = stack[stack.length - 1]!;
      if (stack.length === 1) throw new XmlError(`unexpected end tag ${rawName}`);
      const name = rename(rawName, nsStack[nsStack.length - 1]!, false);
      if (name !== open.name) throw new XmlError(`mismatched end tag ${rawName}`);
      stack.pop();
      nsStack.pop();
      i = e + 1;
      continue;
    }
    // a start tag
    let j = lt + 1;
    while (j < n && !isNameEnd(src.charCodeAt(j))) j++;
    const rawName = src.slice(lt + 1, j);
    if (!rawName) throw new XmlError('empty tag name');
    const rawAttrs: [string, string][] = [];
    let selfClosing = false;
    for (;;) {
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      if (j >= n) throw new XmlError('unclosed start tag');
      const c = src.charCodeAt(j);
      if (c === 62 /* > */) {
        j++;
        break;
      }
      if (c === 47 /* / */) {
        if (src.charCodeAt(j + 1) !== 62) throw new XmlError('malformed self-closing tag');
        selfClosing = true;
        j += 2;
        break;
      }
      const a0 = j;
      while (j < n && !isNameEnd(src.charCodeAt(j))) j++;
      const an = src.slice(a0, j);
      if (!an) throw new XmlError('malformed attribute');
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      if (src.charCodeAt(j) !== 61 /* = */) throw new XmlError(`attribute ${an} without a value`);
      j++;
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      const q = src.charCodeAt(j);
      if (q !== 34 && q !== 39) throw new XmlError(`attribute ${an} not quoted`);
      const end = src.indexOf(q === 34 ? '"' : "'", j + 1);
      if (end < 0) throw new XmlError(`unclosed attribute ${an}`);
      const rawValue = src.slice(j + 1, end);
      if (rawValue.indexOf('<') >= 0) throw new XmlError(`'<' in attribute ${an}`);
      rawAttrs.push([an, decodeEntities(rawValue.replace(/[\t\n\r]/g, ' '))]);
      j = end + 1;
    }

    let ns = nsStack[nsStack.length - 1]!;
    if (canonical) {
      let copied = false;
      for (const [k, v] of rawAttrs) {
        if (k === 'xmlns' || k.startsWith('xmlns:')) {
          if (!copied) {
            ns = { ...ns };
            copied = true;
          }
          (ns as Record<string, string>)[k === 'xmlns' ? '' : k.slice(6)] = v;
        }
      }
    }
    const attrs: Record<string, string> = {};
    for (const [k, v] of rawAttrs) attrs[rename(k, ns, true)] = v;
    const el: XmlElement = { name: rename(rawName, ns, false), attrs, children: [] };
    const parent = stack[stack.length - 1]!;
    if (parent === doc) {
      if (rootSeen) throw new XmlError('more than one root element');
      rootSeen = true;
    }
    // the element's depth (root = 1) is stack.length
    if (stack.length > XML_LIMITS.maxDepth) throw new XmlError('xml_too_deep');
    parent.children.push(el);
    if (!selfClosing) {
      stack.push(el);
      nsStack.push(ns);
    }
    i = j;
  }
  if (stack.length !== 1) throw new XmlError(`unclosed element ${stack[stack.length - 1]!.name}`);
  const root = doc.children.find((c): c is XmlElement => typeof c !== 'string');
  if (!root) throw new XmlError('no root element');
  return root;
}

/* ------------------------------------------------------------------ helpers */

export const isElement = (n: XmlNode | undefined): n is XmlElement => n !== undefined && typeof n !== 'string';

/** The first child element with this name. */
export function child(el: XmlElement | undefined, name: string): XmlElement | undefined {
  if (!el) return undefined;
  for (const c of el.children) if (typeof c !== 'string' && c.name === name) return c;
  return undefined;
}

/** The child elements (with this name when given), in order. */
export function children(el: XmlElement | undefined, name?: string): XmlElement[] {
  if (!el) return [];
  const out: XmlElement[] = [];
  for (const c of el.children) if (typeof c !== 'string' && (name === undefined || c.name === name)) out.push(c);
  return out;
}

/** An attribute's value (`attr(el, 'w:val')`), undefined when absent. */
export function attr(el: XmlElement | undefined, name: string): string | undefined {
  return el ? el.attrs[name] : undefined;
}

/** The concatenated text of an element and all its descendants. */
export function textOf(el: XmlElement | undefined): string {
  if (!el) return '';
  let out = '';
  const walk = (e: XmlElement): void => {
    for (const c of e.children) {
      if (typeof c === 'string') out += c;
      else walk(c);
    }
  };
  walk(el);
  return out;
}

/** Every descendant element with this name (depth first), not entering elements named in `skip`. */
export function descendants(el: XmlElement | undefined, name: string, skip: readonly string[] = []): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement): void => {
    for (const c of e.children) {
      if (typeof c === 'string' || skip.includes(c.name)) continue;
      if (c.name === name) out.push(c);
      walk(c);
    }
  };
  if (el) walk(el);
  return out;
}
