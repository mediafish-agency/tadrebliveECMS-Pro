import { describe, expect, it } from 'vitest';
import { LRN_DOC_LIMITS } from '@ecms/shared';
import { chemEntryText, entryPreview, insertEntry, paletteGroupsFor, sourceProblem } from './formula-text';
import { mathliveInsertText, mathliveMacros } from './mathlive-loader';

describe('the equation popover\'s text rules', () => {
  it('insert: at the caret, the first placeholder selected', () => {
    expect(insertEntry('a+', 2, 2, '\\frac{#?}{#?}', 'insert')).toEqual({ text: 'a+\\frac{#?}{#?}', start: 8, end: 10 });
    expect(insertEntry('x', 1, 1, '\\pm', 'insert')).toEqual({ text: 'x\\pm', start: 4, end: 4 });
  });

  it('insert replaces the selection; a command never glues to the next letter', () => {
    expect(insertEntry('a b', 1, 2, '\\cdot', 'insert')).toEqual({ text: 'a\\cdotb'.replace('\\cdotb', '\\cdot b'), start: 7, end: 7 });
    expect(insertEntry('x', 0, 0, '\\alpha', 'insert').text).toBe('\\alpha x');
  });

  it('wrap: the selection goes into the first placeholder, the next one is selected', () => {
    expect(insertEntry('x+1', 0, 3, '\\frac{#?}{#?}', 'wrap')).toEqual({ text: '\\frac{x+1}{#?}', start: 11, end: 13 });
    expect(insertEntry('ab', 0, 2, '\\sqrt{#?}', 'wrap')).toEqual({ text: '\\sqrt{ab}', start: 9, end: 9 });
    // nothing selected: a wrap entry inserts like any other
    expect(insertEntry('', 0, 0, '\\sqrt{#?}', 'wrap')).toEqual({ text: '\\sqrt{#?}', start: 6, end: 8 });
  });

  it('out-of-range selections are clamped', () => {
    expect(insertEntry('ab', 9, -3, 'x', 'insert')).toEqual({ text: 'x', start: 1, end: 1 });
  });

  it('chemistry entries lose their \\ce{} in the chemistry tab', () => {
    expect(chemEntryText('\\ce{->[\\Delta]}')).toBe('->[\\Delta]');
    expect(chemEntryText('\\ce{^{2+}}')).toBe('^{2+}');
    expect(chemEntryText('x')).toBe('x');
    expect(entryPreview('\\frac{#?}{#?}')).toBe('\\frac{\\square}{\\square}');
  });

  it('each tab offers what it can render: chem → chemistry only; visual → no \\ce / \\pu; LaTeX → everything', () => {
    expect(paletteGroupsFor('chem').map((g) => g.key)).toEqual(['chemistry']);
    expect(paletteGroupsFor('latex')).toHaveLength(8);
    const visual = paletteGroupsFor('visual');
    expect(visual.map((g) => g.key)).not.toContain('chemistry');
    expect(visual.flatMap((g) => g.entries).some((e) => /\\(?:ce|pu)\{/.test(e.latex))).toBe(false);
    expect(visual.find((g) => g.key === 'physics')!.entries.length).toBeGreaterThan(5);
  });

  it('sources: blank or over the limits are refused', () => {
    expect(sourceProblem('  ', 'math', LRN_DOC_LIMITS)).toBe('empty');
    expect(sourceProblem('x'.repeat(2001), 'math', LRN_DOC_LIMITS)).toBe('too_long');
    expect(sourceProblem('x'.repeat(501), 'chem', LRN_DOC_LIMITS)).toBe('too_long');
    expect(sourceProblem('H2O', 'chem', LRN_DOC_LIMITS)).toBeNull();
  });

  it('MathLive: wrap entries use #@ for the selection; the fixed macros are taught with their argument counts', () => {
    expect(mathliveInsertText('\\frac{#?}{#?}', 'wrap')).toBe('\\frac{#@}{#?}');
    expect(mathliveInsertText('\\frac{#?}{#?}', 'insert')).toBe('\\frac{#?}{#?}');
    const m = mathliveMacros();
    expect(m['abs']).toEqual({ def: '\\left|#1\\right|', args: 1, captureSelection: false, expand: false });
    expect(m['dv']!.args).toBe(2);
    expect(m['R']!.args).toBe(0);
  });
});
