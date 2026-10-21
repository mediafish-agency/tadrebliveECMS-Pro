/**
 * The engine's display formats (display-formats.ts, display-text.ts): a registered model's field reads in its words —
 * nested words in a param, bilingual words, a reference after them — and a key without a translation (its scope not
 * there yet) leaves the raw value; the generic form then shows a json field that has rows; a group's header uses the
 * grouped field's words; a model without a format is untouched.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { describe, expect, it } from 'vitest';
import { getModelDef, type GroupRow, type L, type ModelDef } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { statusField } from '../domain/model-meta';
import { autoFormFields } from '../form/form-view';
import { groupLabelOf } from '../list/list-table';
import { DISPLAY_FORMATS, DisplayFormats, type DisplayFormat } from './display-formats';
import { displayWords } from './display-text';

const TEXTS: Record<string, string> = {
  'x.kind.big': 'كبير', 'x.subject.of': 'من {{a}} إلى {{b}}', 'x.env.test': 'التجريبية', 'x.env.live': 'الفعلية', 'x.row.size': 'الحجم',
};
const tr = (key: string, params: Record<string, unknown> = {}) =>
  (TEXTS[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, p: string) => String(params[p]));
const l = (label: L) => label.ar;

const FORMAT: DisplayFormat = {
  model: 'widget',
  scope: 'x',
  text: {
    kind: (v) => (v === 'big' ? { key: 'x.kind.big' } : null),
    subject: (v, r) => ({ key: 'x.subject.of', params: { a: { key: 'x.env.test' }, b: { key: 'x.env.live' } }, ref: `${String(v)}/${String(r['kind'])}` }),
  },
  rows: { details: (v) => Object.entries(v as Record<string, unknown>).map(([key, value]) => ({ key, label: { key: `x.row.${key}` }, value: String(value) })) },
};

function service(list: readonly DisplayFormat[] = [FORMAT]): DisplayFormats {
  const injector = Injector.create({
    providers: [
      { provide: DISPLAY_FORMATS, useValue: list },
      { provide: I18nService, useValue: { lang: signal('ar'), t: (k: string, p?: Record<string, unknown>) => tr(k, p), l } },
      { provide: TranslocoService, useValue: {} },
      { provide: DisplayFormats, useClass: DisplayFormats },
    ],
  });
  return runInInjectionContext(injector, () => injector.get(DisplayFormats));
}

describe('displayWords', () => {
  it('a key with params, nested words in a param, bilingual words', () => {
    expect(displayWords({ key: 'x.subject.of', params: { a: { key: 'x.env.test' }, b: 'هناك' } }, tr, l)).toBe('من التجريبية إلى هناك');
    expect(displayWords({ label: { ar: 'مستحقة', en: 'Open' } }, tr, l)).toBe('مستحقة');
    // a nested text's reference follows its words
    expect(displayWords({ key: 'x.subject.of', params: { a: { key: 'x.env.test', ref: '#1' }, b: 2 } }, tr, l)).toBe('من التجريبية #1 إلى 2');
  });

  it('a key without its translation (the scope not loaded yet, or none) → null: the raw value shows', () => {
    expect(displayWords({ key: 'x.kind.nothing' }, tr, l)).toBeNull();
    expect(displayWords({ key: 'x.subject.of', params: { a: { key: 'x.missing' } } }, tr, l)).toBeNull();
    expect(displayWords({}, tr, l)).toBeNull();
    expect(displayWords({ key: 'x.kind.big' }, () => '', l)).toBeNull(); // the language file itself not there yet
  });
});

describe('DisplayFormats', () => {
  it('a registered model\'s text and rows; others get nothing (the engine\'s own rendering)', () => {
    const f = service();
    expect(f.text('widget', 'kind')).toBe(FORMAT.text!['kind']);
    expect(f.text('widget', 'other')).toBeNull();
    expect(f.text('student', 'kind')).toBeNull();
    expect(f.text(null, 'kind')).toBeNull();
    expect(f.rows('widget', 'details')).toBe(FORMAT.rows!['details']);
    expect([...f.rowFields('widget')]).toEqual(['details']);
    expect([...f.rowFields('student')]).toEqual([]);
  });

  it('words and the plain form (words · reference) of what a format answers', () => {
    const f = service();
    const t = f.text('widget', 'subject')!('s1', { kind: 'big' });
    expect(f.words(t)).toBe('من التجريبية إلى الفعلية');
    expect(f.plain(t)).toBe('من التجريبية إلى الفعلية · s1/big');
    expect(f.plain(f.text('widget', 'kind')!('big', {}))).toBe('كبير');
    expect(f.words(null)).toBeNull();
    expect(f.plain({ key: 'x.nope' })).toBeNull();
  });
});

describe('the generic list and form with a format', () => {
  it('a json field with rows is on the read-only record\'s form; without, it stays hidden', () => {
    const meta = getModelDef('ops-alert', 'platform') as ModelDef;
    expect(autoFormFields(meta, statusField(meta))).not.toContain('details');
    expect(autoFormFields(meta, statusField(meta), new Set(['details']))).toContain('details');
    // nothing registered: the same layout as before
    const lead = getModelDef('lead', 'platform') as ModelDef;
    expect(autoFormFields(lead, statusField(lead), new Set())).toEqual(autoFormFields(lead, statusField(lead)));
  });

  it('a group\'s header: the grouped field\'s words for its raw key, else the server\'s label', () => {
    const f = service();
    const store = { meta: () => ({ name: 'widget' }), groupBy: () => [{ field: 'kind' }, { field: 'size' }] };
    const row = (key: unknown[], labels: string[]): GroupRow => ({ key, labels, count: 1, sums: {}, domain: [] as unknown as GroupRow['domain'] });
    expect(groupLabelOf(row(['big'], ['big']), store, f)).toBe('كبير');
    expect(groupLabelOf(row(['small'], ['small']), store, f)).toBe('small'); // no words for it
    expect(groupLabelOf(row(['big', 3], ['big', '3']), store, f)).toBe('3'); // the second level has no format
    expect(groupLabelOf(row([null], ['']), store, f)).toBe('');
  });
});
