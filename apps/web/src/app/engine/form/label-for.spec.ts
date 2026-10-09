import { describe, expect, it } from 'vitest';
import { LABELLED_CONTROL, linkLabel, type LabelNode } from './label-for';

/** A label inside a `<tui-textfield>` whose control is `control` (null = the textfield has none). */
function label(control: { id: string } | null, opts: { htmlFor?: string; wraps?: boolean; inTextfield?: boolean } = {}) {
  const asked: string[] = [];
  const node: LabelNode = {
    htmlFor: opts.htmlFor ?? '',
    querySelector: () => (opts.wraps ? {} : null),
    closest: (sel) => {
      if (sel !== 'tui-textfield' || opts.inTextfield === false) return null;
      return { querySelector: (s: string) => (asked.push(s), control) };
    },
  };
  return { node, asked };
}

describe('linkLabel: a Taiga textfield label names its control (accessible name)', () => {
  it('points the label at the control Taiga already gave an id', () => {
    const control = { id: 'tui_12abc' };
    const { node, asked } = label(control);
    expect(linkLabel(node, () => 'unused')).toBe('tui_12abc');
    expect(node.htmlFor).toBe('tui_12abc');
    expect(control.id).toBe('tui_12abc');
    expect(asked).toEqual([LABELLED_CONTROL]);
  });

  it('gives a control without an id one, then points the label at it', () => {
    const control = { id: '' };
    const { node } = label(control);
    expect(linkLabel(node, () => 'ecms-field-7')).toBe('ecms-field-7');
    expect(control.id).toBe('ecms-field-7');
    expect(node.htmlFor).toBe('ecms-field-7');
  });

  it('leaves a label alone that already names its control or wraps it (checkbox / switch rows)', () => {
    const named = label({ id: 'x' }, { htmlFor: 'explicit-id' });
    expect(linkLabel(named.node)).toBeNull();
    expect(named.node.htmlFor).toBe('explicit-id');
    const wrapping = label({ id: 'x' }, { wraps: true });
    expect(linkLabel(wrapping.node)).toBeNull();
    expect(wrapping.node.htmlFor).toBe('');
  });

  it('does nothing outside a textfield or when the textfield has no text control', () => {
    expect(linkLabel(label({ id: 'x' }, { inTextfield: false }).node)).toBeNull();
    expect(linkLabel(label(null).node)).toBeNull();
  });

  it('never picks a checkbox, radio or hidden input as the named control', () => {
    expect(LABELLED_CONTROL).toContain(':not([type=checkbox])');
    expect(LABELLED_CONTROL).toContain(':not([type=radio])');
    expect(LABELLED_CONTROL).toContain(':not([type=hidden])');
    expect(LABELLED_CONTROL).toContain('textarea');
  });
});
