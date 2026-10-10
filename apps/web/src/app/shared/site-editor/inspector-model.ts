/**
 * The inspector is GENERATED from the block catalog's field hints (@ecms/shared site/blocks.ts `BlockDef.fields`),
 * never written per block (docs/SAAS-DESIGN.md §5.3): this module maps each hint to the control that edits it, decides
 * which fields a layout shows (`BlockField.variants` through blockFieldApplies), builds the empty value of a new list
 * item so the section stays valid against the block's zod schema, and turns missingRequired / zod issues into the
 * per-field completeness dots and errors. Pure; inspector-model.spec.ts walks EVERY block of the catalog. Every lookup
 * takes the catalog of the editor's scope (`BlockCatalog`; the platform's by default, a center's in Phase 3).
 */
import {
  PLATFORM_BLOCK_CATALOG, blockFieldApplies,
  type AnySection, type BlockCatalog, type BlockDef, type BlockField, type BlockFieldOption, type L, type Lang,
} from '@ecms/shared';
import { getAt, pathKey, setAt, type FieldPath } from './doc-ops';

/** The control drawn for a field. Bilingual ones (`-l`) show Arabic and English side by side with «نسخ من العربية». */
export type InspectorControl =
  | 'text-l' | 'textarea-l' | 'markdown-l'
  /** a language-neutral line (a logo's name, a tag) */
  | 'text'
  /** `{label: L, href}`, or null when the field is optional */
  | 'link'
  /** a bare allowlisted href, or null */
  | 'url'
  | 'media' | 'icon' | 'select' | 'toggle'
  /** a number written as text ('1200', '98.5'), shown left to right */
  | 'number'
  /** a list of objects edited with the item's own fields */
  | 'list'
  /** a list of bare `L` lines (BlockField.scalar) */
  | 'lines'
  /** a YouTube video id (a URL is accepted and reduced to the id) */
  | 'video'
  /** a site-kit drawing from `options`, or none */
  | 'mock'
  /** a list of short codes (plan codes) */
  | 'tags';

/** The data key of a center block's guardian-consent toggle; its stamp sits beside it (`consentStamp`, server-written). */
export const CONSENT_KEY = 'guardianConsent';
export const CONSENT_STAMP_KEY = 'consentStamp';

/**
 * The guardian's consent toggle of a center block (`guardianConsent`, site/center-blocks.ts): the inspector draws it as
 * a switch with the server's stamp under it (who confirmed it and when) and a warning while publishing needs it.
 */
export const isConsentField = (field: Pick<BlockField, 'key' | 'kind'>): boolean => field.kind === 'toggle' && field.key === CONSENT_KEY;

export const BILINGUAL_CONTROLS: ReadonlySet<InspectorControl> = new Set(['text-l', 'textarea-l', 'markdown-l']);

export function controlOf(field: BlockField): InspectorControl {
  switch (field.kind) {
    case 'text': return field.bilingual === false ? 'text' : 'text-l';
    case 'textarea': return 'textarea-l';
    case 'markdown': return 'markdown-l';
    case 'list': return field.scalar ? 'lines' : 'list';
    default: return field.kind;
  }
}

/** The catalog entry of a section (null for an unknown type: the editor shows it read-only). */
export const blockOf = (type: string, catalog: BlockCatalog = PLATFORM_BLOCK_CATALOG): BlockDef | null =>
  (catalog.isBlockType(type) ? (catalog.blocks[type] ?? null) : null);

/** The section's layout: its own `variant`, else the block's first. */
export const variantOf = (section: Pick<AnySection, 'type' | 'variant'>, catalog: BlockCatalog = PLATFORM_BLOCK_CATALOG): string | null =>
  section.variant ?? blockOf(section.type, catalog)?.variants[0]?.value ?? null;

/** The fields a layout uses (the others stay in the data, hidden, and are not checked for publish). */
export const visibleFields = (fields: readonly BlockField[], variant: string | null): BlockField[] => fields.filter((f) => blockFieldApplies(f, variant));

/** Icon of a new list item that needs one (the item's schema refuses an empty icon). */
export const DEFAULT_ITEM_ICON = 'check';

const emptyL = (): L => ({ ar: '', en: '' });

/**
 * The value of a field nobody filled yet, valid against the block schema: empty texts, null for optional links /
 * media / drawings, the first option of a select (a number when `current` is one), a list of `min` new items. A
 * required link starts as `/` with an empty label; a required drawing (mock-screen's `screen`) as its first option.
 */
export function emptyValue(field: BlockField, current?: unknown): unknown {
  switch (controlOf(field)) {
    case 'text-l': case 'textarea-l': case 'markdown-l': return emptyL();
    case 'text': return field.required ? '' : null;
    case 'link': return field.required ? { label: emptyL(), href: '/' } : null;
    case 'url': case 'media': case 'video': return null;
    case 'icon': return DEFAULT_ITEM_ICON;
    case 'select': {
      const first = field.options?.[0]?.value;
      return first === undefined ? null : selectValue(first, current);
    }
    case 'toggle': return false;
    case 'number': return '0';
    case 'list': case 'lines': return Array.from({ length: field.min ?? 0 }, () => newListItem(field));
    case 'tags': return [];
    case 'mock': return field.required ? (field.options?.[0]?.value ?? null) : null;
  }
}

/** A new element of the list field `list`: an empty `L` line for a scalar list, else every item field's empty value. */
export function newListItem(list: BlockField): unknown {
  if (list.scalar) return emptyL();
  const item: Record<string, unknown> = {};
  for (const f of list.item ?? []) item[f.key] = emptyValue(f);
  return item;
}

/**
 * A new element of `list` that the section's own schema accepts (catalog-generic): a plain text the schema refuses as
 * null starts as '' (a center achievement's optional «العام»), one that needs a date as today's (a news item); the
 * fields the schema takes as they are stay untouched. `section` is the section before the item is added, `listPath`
 * its data path, `parse` the catalog's section parser.
 */
export function newListItemIn(
  list: BlockField, section: { type: string; variant?: string; data: unknown }, listPath: FieldPath, parse: (s: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[] }[] } },
  today: string,
): unknown {
  const item = newListItem(list);
  if (list.scalar || !item || typeof item !== 'object') return item;
  const current = getAt(section.data, listPath);
  const index = Array.isArray(current) ? current.length : 0;
  const failing = (candidate: Record<string, unknown>): Set<string> => {
    const data = setAt(section.data, listPath, [...(Array.isArray(current) ? current : []), candidate]);
    const r = parse({ id: 'probe0', type: section.type, ...(section.variant ? { variant: section.variant } : {}), data });
    const out = new Set<string>();
    const prefix = ['data', ...listPath, index].map(String).join('.');
    for (const issue of r.success ? [] : (r.error?.issues ?? [])) {
      const p = issue.path.map(String).join('.');
      if (p.startsWith(`${prefix}.`)) out.add(p.slice(prefix.length + 1).split('.')[0]!);
    }
    return out;
  };
  let next = { ...(item as Record<string, unknown>) };
  for (const key of failing(next)) {
    const field = (list.item ?? []).find((f) => f.key === key);
    if (!field || controlOf(field) !== 'text') continue;
    for (const candidate of ['', today]) {
      const tried = { ...next, [key]: candidate };
      if (!failing(tried).has(key)) {
        next = tried;
        break;
      }
    }
  }
  return next;
}

/**
 * The item field whose value must exist before an item can be added (the item schema refuses null): the media of a
 * logo-strip logo. The list editor opens the media picker first and adds the item with the chosen media.
 */
export const itemPrerequisite = (list: BlockField): BlockField | null =>
  (list.item ?? []).find((f) => f.kind === 'media' && f.required) ?? null;

/** A select's option value as stored: a number where the stored value is a number (feature-grid columns, blog count). */
export function selectValue(raw: string, current: unknown): string | number {
  return typeof current === 'number' && /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw;
}

export const optionKey = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

export const optionLabel = (field: BlockField, value: unknown, lang: Lang): string => {
  const o = field.options?.find((x: BlockFieldOption) => x.value === optionKey(value));
  return o ? o.label[lang] || o.label.ar : optionKey(value);
};

/* ------------------------------------------------------------------ completeness and errors */

/** A section's required-but-empty paths per offered language (missingRequired skips a language the section hides). */
export function missingByLang(section: AnySection, langs: readonly Lang[], catalog: BlockCatalog = PLATFORM_BLOCK_CATALOG): Record<Lang, ReadonlySet<string>> {
  return {
    ar: new Set(langs.includes('ar') ? catalog.missingRequired(section, 'ar') : []),
    en: new Set(langs.includes('en') ? catalog.missingRequired(section, 'en') : []),
  };
}

/** Whether `key` or anything inside it ('items.2' covers 'items.2.title') is in the set. */
export function missingUnder(set: ReadonlySet<string>, key: string): boolean {
  if (set.has(key)) return true;
  const prefix = `${key}.`;
  for (const p of set) if (p.startsWith(prefix)) return true;
  return false;
}

/** The completeness dot of a field / section in one language: 'off' when the language is not offered or hidden. */
export type Completeness = 'complete' | 'missing' | 'off';

export function completeness(section: Pick<AnySection, 'hidden'>, langs: readonly Lang[], lang: Lang, set: ReadonlySet<string>, key?: string): Completeness {
  if (!langs.includes(lang) || section.hidden?.[lang]) return 'off';
  const missing = key === undefined ? set.size > 0 : missingUnder(set, key);
  return missing ? 'missing' : 'complete';
}

/**
 * The zod problems of a section as `dataPath → message` ('items.2.icon' → 'Invalid string…'), plus `''` for the
 * section itself (an unknown type, a bad id). Empty when the section is valid.
 */
export function sectionIssues(section: unknown, catalog: BlockCatalog = PLATFORM_BLOCK_CATALOG): Map<string, string> {
  const out = new Map<string, string>();
  const r = catalog.parseSection(section);
  if (r.success) return out;
  for (const issue of r.error.issues) {
    const p = issue.path.map((s) => (typeof s === 'symbol' ? String(s.description) : s));
    const key = p[0] === 'data' ? pathKey(p.slice(1) as FieldPath) : '';
    if (!out.has(key)) out.set(key, issue.message);
  }
  return out;
}

/** The problem of `key` or of anything inside it (a list shows the first problem of its items). */
export function issueUnder(issues: ReadonlyMap<string, string>, key: string): string | null {
  const own = issues.get(key);
  if (own !== undefined) return own;
  const prefix = `${key}.`;
  for (const [k, m] of issues) if (k.startsWith(prefix)) return m;
  return null;
}

/* ------------------------------------------------------------------ list items */

const lText = (v: unknown, lang: Lang): string =>
  v && typeof v === 'object' && typeof (v as L)[lang] === 'string' ? (v as L)[lang].trim() : '';

/** The caption of a list row in the editor: the item's first non-empty text field (or line), else ''. */
export function itemCaption(list: BlockField, item: unknown, lang: Lang): string {
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  if (list.scalar) return lText(item, lang) || lText(item, other);
  for (const f of list.item ?? []) {
    const c = controlOf(f);
    const v = getAt(item, [f.key]);
    if (BILINGUAL_CONTROLS.has(c)) {
      const t = lText(v, lang) || lText(v, other);
      if (t) return t;
    } else if (c === 'link') {
      const t = lText((v as { label?: unknown } | null)?.label, lang);
      if (t) return t;
    } else if (c === 'text' && typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/** Whether a list may get another item / lose one (BlockField.max / min). */
export const canAddItem = (list: BlockField, length: number): boolean => list.max === undefined || length < list.max;
export const canRemoveItem = (list: BlockField, length: number): boolean => list.min === undefined || length > list.min;

/** «نسخ من العربية» of a link's label. */
export const copyLinkArabic = <T extends { label: L }>(link: T): T => ({ ...link, label: { ar: link.label.ar, en: link.label.ar } });

/** A YouTube id from an id or a youtube.com / youtu.be URL (watch?v=, /embed/, /shorts/, /live/); null when none. */
export function parseYoutubeId(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#/].*)?$/.exec(s);
  return m ? m[1]! : null;
}

/**
 * The labels along a data path of a section, for messages: 'items.2.title' of a feature grid →
 * ['المزايا', '3', 'العنوان'] (list positions count from 1). Unknown steps are kept as they are.
 */
export function fieldTrail(type: string, path: string, lang: Lang, catalog: BlockCatalog = PLATFORM_BLOCK_CATALOG): string[] {
  const block = blockOf(type, catalog);
  const out: string[] = [];
  let fields: readonly BlockField[] | undefined = block?.fields;
  let scalarItem = false;
  for (const step of path.split('.').filter(Boolean)) {
    if (/^\d+$/.test(step)) {
      out.push(String(Number(step) + 1));
      if (scalarItem) fields = undefined;
      continue;
    }
    const f = fields?.find((x) => x.key === step);
    out.push(f ? f.label[lang] || f.label.ar : step);
    scalarItem = !!f?.scalar;
    fields = f?.item;
  }
  return out;
}

/** The API's rule for a legal page's version (cms/schemas.ts legalVersionSchema): what consents record. */
export const LEGAL_VERSION_RE = /^[A-Za-z0-9._-]{1,20}$/;

/**
 * A legal version as typed: Arabic-Indic digits and the Arabic decimal separator become ASCII («١٫١» → «1.1»); empty
 * = no version. `ok` = false keeps it out of the draft (the API refuses the whole save for it).
 */
export function legalVersionInput(raw: string): { text: string; value: string | null; ok: boolean } {
  const text = raw
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, '.')
    .trim();
  if (!text) return { text, value: null, ok: true };
  return LEGAL_VERSION_RE.test(text) ? { text, value: text, ok: true } : { text, value: null, ok: false };
}
