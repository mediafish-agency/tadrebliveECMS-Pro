import { describe, expect, it } from 'vitest';
import { attr, child, children, decodeEntities, descendants, parseXml, textOf, XML_LIMITS, XmlError } from './xml';

describe('the Word import XML parser (xml.ts)', () => {
  it('builds the element tree with prefixed names, attributes and text', () => {
    const root = parseXml('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:p a="1" w:val=\'x y\'><w:r><w:t>hi</w:t></w:r><w:r/></w:p>');
    expect(root.name).toBe('w:p');
    expect(root.attrs).toEqual({ a: '1', 'w:val': 'x y' });
    expect(children(root, 'w:r')).toHaveLength(2);
    expect(child(child(root, 'w:r'), 'w:t')?.children).toEqual(['hi']);
    expect(attr(root, 'w:val')).toBe('x y');
    expect(attr(root, 'missing')).toBeUndefined();
    expect(textOf(root)).toBe('hi');
  });

  it('decodes the five entities and character references, in text and attributes', () => {
    const root = parseXml('<a v="&quot;&lt;&amp;&gt;&apos;&#65;&#x42;">&amp;&lt;&gt;&quot;&apos;&#1587;&#x661; &unknown;</a>');
    expect(attr(root, 'v')).toBe('"<&>\'AB');
    expect(textOf(root)).toBe('&<>"\'س١ &unknown;');
    expect(decodeEntities('&#0;&#x110000;&#xD800;')).toBe('���');
    expect(decodeEntities('no entities')).toBe('no entities');
  });

  it('reads CDATA as text (merged with the text around it) and skips comments and processing instructions', () => {
    const root = parseXml('<a>x<![CDATA[<b>&amp;</b>]]>y<!-- a comment --><?pi data?>z</a>');
    expect(root.children).toEqual(['x<b>&amp;</b>yz']);
  });

  it('handles self-closing tags, whitespace inside tags and CRLF line ends', () => {
    const root = parseXml('<a >\r\n<b/><c  x = "1"   /><d></d >\r\n</a>');
    expect(children(root).map((c) => c.name)).toEqual(['b', 'c', 'd']);
    expect(attr(child(root, 'c'), 'x')).toBe('1');
    expect(root.children.filter((c) => typeof c === 'string').join('')).toBe('\n\n');
  });

  it('keeps the whitespace of a preserved text', () => {
    expect(textOf(parseXml('<w:t xml:space="preserve">  two  spaces </w:t>'))).toBe('  two  spaces ');
  });

  it('refuses a DOCTYPE (no entity expansion)', () => {
    expect(() => parseXml('<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><a>&lol;</a>')).toThrow(XmlError);
    expect(() => parseXml('<!doctype html><a/>')).toThrow(/doctype_refused/);
  });

  it('refuses nesting deeper than the limit, accepts the limit itself', () => {
    const deep = (n: number): string => '<a>'.repeat(n) + '</a>'.repeat(n);
    expect(() => parseXml(deep(XML_LIMITS.maxDepth))).not.toThrow();
    expect(() => parseXml(deep(XML_LIMITS.maxDepth + 1))).toThrow(/xml_too_deep/);
    expect(() => parseXml(`${'<a>'.repeat(XML_LIMITS.maxDepth)}<b/>${'</a>'.repeat(XML_LIMITS.maxDepth)}`)).toThrow(/xml_too_deep/);
  });

  it('refuses an input over the size limit', () => {
    expect(() => parseXml(`<a>${' '.repeat(XML_LIMITS.maxChars)}</a>`)).toThrow(/xml_too_large/);
  });

  it('refuses malformed documents', () => {
    for (const bad of ['<a>', '<a></b>', '</a>', '<a x=1/>', '<a x/>', '<a x="1/>', '<a><!-- x</a>', '<a/><b/>', 'text<a/>', '', '<a><![CDATA[x</a>', '<a x="<"/>']) {
      expect(() => parseXml(bad), bad).toThrow(XmlError);
    }
  });

  it('maps namespace prefixes to canonical ones on request', () => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const R = 'http://schemas.openxmlformats.org/package/2006/relationships';
    const canonical = { [W]: 'w', [R]: '' };
    const root = parseXml(`<x:document xmlns:x="${W}"><x:body><x:p x:rsid="1" plain="2"/></x:body></x:document>`, { canonical });
    expect(root.name).toBe('w:document');
    expect(child(child(root, 'w:body'), 'w:p')?.attrs).toEqual({ 'w:rsid': '1', plain: '2' });
    const def = parseXml(`<document xmlns="${W}"><p/></document>`, { canonical });
    expect(children(def).map((c) => c.name)).toEqual(['w:p']);
    const rels = parseXml(`<Relationships xmlns="${R}"><Relationship Id="rId1"/></Relationships>`, { canonical });
    expect(child(rels, 'Relationship')?.attrs['Id']).toBe('rId1');
    // an unknown namespace keeps its prefix; without options nothing is renamed
    expect(parseXml(`<q:a xmlns:q="urn:other"/>`, { canonical }).name).toBe('q:a');
    expect(parseXml(`<x:a xmlns:x="${W}"/>`).name).toBe('x:a');
  });

  it('finds descendants without entering skipped elements', () => {
    const root = parseXml('<a><b><c id="1"/></b><skip><c id="2"/></skip><c id="3"/></a>');
    expect(descendants(root, 'c', ['skip']).map((c) => attr(c, 'id'))).toEqual(['1', '3']);
    expect(descendants(root, 'c').map((c) => attr(c, 'id'))).toEqual(['1', '2', '3']);
  });
});
