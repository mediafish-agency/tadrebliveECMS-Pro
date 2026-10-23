/**
 * The Word import end to end (L-Q2): .docx packages built in memory with fflate from XML strings → readDocx →
 * wordToQuestions. Every produced document must pass checkLrnDoc once the placeholder image ids are filled in, and every
 * formula must parse in KaTeX (the API's content check does both again).
 */
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync, type Zippable } from 'fflate';
import katex from 'katex';
import { checkLrnDoc, lrnDocFormulas, lrnKatexOptions, type LrnDoc } from '@ecms/shared';
import { importWordFile, OMML_UNSUPPORTED_TEXT, readDocx, WORD_IMAGE_ALT, WordImportError, wordToQuestions, type WordImportResult, type WordQuestion } from './index';

/* ------------------------------------------------------------------ building .docx files */

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
].join(' ');
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** a 1×1 transparent PNG */
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01,
  0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** numbering.xml: list 0 = questions «1.» with lettered sub-levels «أ)»; list 1 = an abjad list «أ-» (num 2, num 3 restarts it) */
const NUMBERING = [
  '<w:abstractNum w:abstractNumId="0">',
  '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>',
  '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="arabicAbjad"/><w:lvlText w:val="%2)"/></w:lvl>',
  '</w:abstractNum>',
  '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="arabicAbjad"/><w:lvlText w:val="%1-"/></w:lvl></w:abstractNum>',
  '<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="(%1)"/></w:lvl></w:abstractNum>',
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
  '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>',
  '<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>',
  '<w:num w:numId="4"><w:abstractNumId w:val="2"/></w:num>',
].join('');

const STYLES = [
  '<w:style w:type="paragraph" w:styleId="ListNumber"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>',
  '<w:style w:type="character" w:styleId="Strong"><w:rPr><w:b/></w:rPr></w:style>',
].join('');

interface DocxOpts {
  numbering?: boolean;
  files?: Zippable;
  omitDocument?: boolean;
}

function docx(body: string, o: DocxOpts = {}): Uint8Array {
  const xml = (s: string): Uint8Array => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`);
  const rels = [
    `<Relationship Id="rIdImg1" Type="${REL_TYPE}/image" Target="media/image1.png"/>`,
    `<Relationship Id="rIdEmf" Type="${REL_TYPE}/image" Target="media/image2.emf"/>`,
    `<Relationship Id="rIdOle" Type="${REL_TYPE}/oleObject" Target="embeddings/oleObject1.bin"/>`,
    `<Relationship Id="rIdLinked" Type="${REL_TYPE}/image" Target="https://example.com/a.png" TargetMode="External"/>`,
    `<Relationship Id="rIdNum" Type="${REL_TYPE}/numbering" Target="numbering.xml"/>`,
    `<Relationship Id="rIdStyles" Type="${REL_TYPE}/styles" Target="styles.xml"/>`,
  ].join('');
  const files: Zippable = {
    '[Content_Types].xml': xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': xml(`<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/_rels/document.xml.rels': xml(`<Relationships xmlns="${REL_NS}">${rels}</Relationships>`),
    'word/styles.xml': xml(`<w:styles ${NS}>${STYLES}</w:styles>`),
    'word/media/image1.png': PNG,
    'word/media/image2.emf': new Uint8Array([1, 0, 0, 0, 0x6c, 0, 0, 0]),
    ...(o.numbering ? { 'word/numbering.xml': xml(`<w:numbering ${NS}>${NUMBERING}</w:numbering>`) } : {}),
    ...(o.omitDocument ? {} : { 'word/document.xml': xml(`<w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`) }),
    ...o.files,
  };
  return zipSync(files);
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** a text run; `rPr` = the inside of w:rPr */
const t = (text: string, rPr = ''): string => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
const p = (inner: string, pPr = ''): string => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
/** plain paragraphs, one per line */
const lines = (...texts: string[]): string => texts.map((x) => p(t(x))).join('');
const num = (numId: number, ilvl = 0): string => `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`;
const BOLD = '<w:b/><w:bCs/>';
const HIGHLIGHT = '<w:highlight w:val="yellow"/>';
const BR = '<w:r><w:br/></w:r>';
const TAB = '<w:r><w:tab/></w:r>';
const image = (rid = 'rIdImg1'): string =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="952500" cy="952500"/><wp:docPr id="1" name="Picture 1" descr="x"/>`
  + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr>`
  + `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
const vmlImage = (rid = 'rIdImg1'): string => `<w:r><w:pict><v:shape id="s1" style="width:10pt;height:10pt"><v:imagedata r:id="${rid}" o:title=""/></v:shape></w:pict></w:r>`;
const mathType = (progId = 'Equation.DSMT4'): string =>
  `<w:r><w:object w:dxaOrig="400" w:dyaOrig="300"><v:shape id="_x0000_i1025" type="#_x0000_t75"><v:imagedata r:id="rIdEmf" o:title=""/></v:shape>`
  + `<o:OLEObject Type="Embed" ProgID="${progId}" ShapeID="_x0000_i1025" DrawAspect="Content" ObjectID="_1" r:id="rIdOle"/></w:object></w:r>`;
const mr = (x: string): string => `<m:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t>${esc(x)}</m:t></m:r>`;
const msup = (base: string, s: string): string => `<m:sSup><m:sSupPr><m:ctrlPr/></m:sSupPr><m:e>${base}</m:e><m:sup>${s}</m:sup></m:sSup>`;
const math = (inner: string): string => `<m:oMath>${inner}</m:oMath>`;
const mathPara = (inner: string): string => `<m:oMathPara><m:oMath>${inner}</m:oMath></m:oMathPara>`;
const table = (rows: string[][]): string =>
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid/>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:tcPr/>${p(t(c))}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;

/* ------------------------------------------------------------------ checking results */

const withIds = (d: LrnDoc): unknown => JSON.parse(JSON.stringify(d).replace(/"mediaId":0/g, '"mediaId":1'));

/** Every document passes checkLrnDoc and every formula parses in KaTeX. */
function expectValid(res: WordImportResult): void {
  for (const q of res.questions) {
    const docs: [LrnDoc, 'stem' | 'choice' | 'explanation'][] = [[q.write.stem, 'stem'], ...q.write.choices.map((c) => [c.doc, 'choice'] as [LrnDoc, 'choice'])];
    if (q.write.explanation) docs.push([q.write.explanation, 'explanation']);
    for (const [doc, kind] of docs) {
      const check = checkLrnDoc(withIds(doc), kind);
      expect(check.ok, `${q.index} ${kind}: ${JSON.stringify(check)}`).toBe(true);
      for (const f of lrnDocFormulas(doc)) expect(() => katex.renderToString(f.source, { ...lrnKatexOptions(f.display), throwOnError: true })).not.toThrow();
      expect(JSON.stringify(doc)).not.toMatch(/"text":""/);
    }
  }
}

function run(body: string, o: DocxOpts = {}): WordImportResult {
  const res = importWordFile(docx(body, o), { bankId: 7 });
  expectValid(res);
  return res;
}

/** a document's plain text, paragraphs joined by « | », formulas as $…$ */
function plain(doc: LrnDoc): string {
  return doc.content.map((b) => {
    if (b.type === 'paragraph') return (b.content ?? []).map((n) => (n.type === 'text' ? n.text : n.type === 'inlineMath' ? `$${n.attrs.latex}$` : n.type === 'hardBreak' ? '\n' : '')).join('');
    if (b.type === 'blockMath') return `$$${b.attrs.latex}$$`;
    if (b.type === 'image') return '[image]';
    return `[${b.type}]`;
  }).join(' | ');
}
const choiceTexts = (q: WordQuestion): string[] => q.write.choices.map((c) => plain(c.doc));

/* ------------------------------------------------------------------ the specs */

describe('readDocx', () => {
  it('reads paragraphs, run formatting, revisions, fields, symbols, tables and list numbering', () => {
    const body = [
      p(t('عنوان'), '<w:pStyle w:val="Title"/>'),
      p(t('سؤال', '<w:b/>') + t(' عادي', '<w:b w:val="0"/><w:bCs w:val="false"/>') + t('مائل', '<w:i/>') + t('خط', '<w:u w:val="single"/>') + t('لا خط', '<w:u w:val="none"/>')),
      p(t('H') + t('2', '<w:vertAlign w:val="subscript"/>') + t('O x') + t('2', '<w:vertAlign w:val="superscript"/>')),
      p(t('أ', HIGHLIGHT) + t('ب', '<w:shd w:val="clear" w:color="auto" w:fill="FFFF00"/>') + t('ج', '<w:shd w:val="clear" w:color="auto" w:fill="auto"/>') + t('مخفي', '<w:vanish/>')),
      p(`<w:ins w:id="1" w:author="x">${t('مضاف')}</w:ins><w:del w:id="2" w:author="x"><w:r><w:delText>محذوف</w:delText></w:r></w:del><w:hyperlink r:id="rIdX">${t(' رابط')}</w:hyperlink><w:smartTag w:uri="u" w:element="e">${t(' وسم')}</w:smartTag>`),
      p(`<w:sdt><w:sdtPr/><w:sdtContent>${t('محتوى')}</w:sdtContent></w:sdt><w:fldSimple w:instr=" PAGE ">${t(' ٣')}</w:fldSimple>${TAB}${t('a')}${BR}${t('b')}<w:r><w:noBreakHyphen/></w:r>${t('c')}`),
      p('<w:r><w:sym w:font="Symbol" w:char="F0B4"/></w:r><w:r><w:sym w:font="Wingdings" w:char="F0FC"/></w:r>' + t('x', '<w:rStyle w:val="Strong"/>')),
      p(t('بنمط القائمة'), '<w:pStyle w:val="ListNumber"/>'),
      p(t('بالترقيم'), num(1)),
      p(t('فرعي'), num(1, 1)),
      p(t('فرعي 2'), num(1, 1)),
      p(t('بالترقيم 3'), num(1)),
      p(t('فرعي من جديد'), num(1, 1)),
      p(t('قائمة أخرى'), num(2)),
      p(t('تكملة'), num(2)),
      p(t('بداية جديدة'), num(3)),
      p(t('ليس مرقمًا'), num(0)),
      table([['1', 'ب'], ['2', 'ج']]),
      p(image() + vmlImage() + image('rIdLinked') + image('rIdMissing') + mathType() + math(mr('x')) + mathPara(mr('y'))),
    ].join('');
    const c = readDocx(docx(body, { numbering: true }));
    const texts = c.paragraphs.map((x) => x.runs.map((r) => (r.kind === 'text' ? r.text : r.kind === 'break' ? '\n' : `[${r.kind}]`)).join(''));
    expect(texts).toEqual([
      'عنوان', 'سؤال عاديمائلخطلا خط', 'H2O x2', 'أبج', 'مضاف رابط وسم', 'محتوى ٣ a\nb-c', '×✓x', 'بنمط القائمة', 'بالترقيم', 'فرعي',
      'فرعي 2', 'بالترقيم 3', 'فرعي من جديد', 'قائمة أخرى', 'تكملة', 'بداية جديدة', 'ليس مرقمًا', '1', 'ب', '2', 'ج',
      '[image][image][image][image][ole][math][math]',
    ]);
    expect(c.paragraphs[0]!.style).toBe('Title');
    const runs1 = c.paragraphs[1]!.runs;
    expect(runs1.map((r) => (r.kind === 'text' ? [r.text, r.bold, r.italic, r.underline] : null))).toEqual([
      ['سؤال', true, false, false], [' عادي', false, false, false], ['مائل', false, true, false], ['خط', false, false, true], ['لا خط', false, false, false],
    ]);
    expect(c.paragraphs[2]!.runs.map((r) => (r.kind === 'text' ? `${r.text}:${r.sub ? 'sub' : r.sup ? 'sup' : '-'}` : ''))).toEqual(['H:-', '2:sub', 'O x:-', '2:sup']);
    expect(c.paragraphs[3]!.runs.map((r) => (r.kind === 'text' ? `${r.text}:${r.highlight}` : ''))).toEqual(['أب:true', 'ج:false']);
    expect(c.paragraphs[6]!.runs.at(-1)).toMatchObject({ text: 'x', bold: true });
    // numbering: labels as Word shows them; deeper levels restart; a startOverride restarts a shared list
    const labels = c.paragraphs.slice(7, 17).map((x) => x.numbering && `${x.numbering.label}|${x.numbering.index}|${x.numbering.ilvl}|${x.numbering.format}`);
    expect(labels).toEqual([
      '1.|1|0|decimal', '2.|2|0|decimal', 'أ)|1|1|arabicAbjad', 'ب)|2|1|arabicAbjad', '3.|3|0|decimal', 'أ)|1|1|arabicAbjad',
      'أ-|1|0|arabicAbjad', 'ب-|2|0|arabicAbjad', 'أ-|1|0|arabicAbjad', null,
    ]);
    // tables: cells row by row
    expect(c.paragraphs.slice(17, 21).map((x) => [x.inTable, x.cell])).toEqual([
      [true, { table: 0, row: 0, col: 0 }], [true, { table: 0, row: 0, col: 1 }], [true, { table: 0, row: 1, col: 0 }], [true, { table: 0, row: 1, col: 1 }],
    ]);
    expect(c.paragraphs[0]!.inTable).toBe(false);
    // images, the OLE object (its preview is not an image), formulas
    expect(c.paragraphs[21]!.runs).toEqual([
      { kind: 'image', target: 'word/media/image1.png' }, { kind: 'image', target: 'word/media/image1.png' }, { kind: 'image', target: '' },
      { kind: 'image', target: '' }, { kind: 'ole', progId: 'Equation.DSMT4' },
      { kind: 'math', latex: 'x', display: false, unsupported: [] }, { kind: 'math', latex: 'y', display: true, unsupported: [] },
    ]);
    expect(c.media.get('word/media/image1.png')).toEqual({ bytes: PNG, mime: 'image/png' });
    expect(c.media.get('word/media/image2.emf')?.mime).toBeNull();
  });

  it('refuses what is not a .docx, too large or unreadable', () => {
    const code = (f: () => unknown): string => {
      try {
        f();
      } catch (e) {
        return e instanceof WordImportError ? e.code : `other: ${String(e)}`;
      }
      return 'no error';
    };
    expect(code(() => readDocx(new Uint8Array(0)))).toBe('not_docx');
    expect(code(() => readDocx(strToU8('just some text, not a zip file at all')))).toBe('not_docx');
    expect(code(() => readDocx(new Uint8Array([0x50, 0x4b, 3, 4, ...new Array(40).fill(0)])))).toBe('not_docx');
    expect(code(() => readDocx(docx('', { omitDocument: true })))).toBe('not_docx');
    expect(code(() => readDocx(zipSync({ 'a.txt': strToU8('x') })))).toBe('not_docx');
    expect(code(() => readDocx(docx('', { files: { 'word/document.xml': strToU8('<w:document><w:body>') } })))).toBe('unreadable');
    expect(code(() => readDocx(docx('', { files: { 'word/document.xml': strToU8('<!DOCTYPE x [<!ENTITY a "b">]><w:document/>') } })))).toBe('unreadable');
    // limits, checked on the central directory before inflating
    const many: Zippable = {};
    for (let i = 0; i < 2001; i++) many[`word/x${i}.xml`] = strToU8('x');
    expect(code(() => readDocx(docx('', { files: many })))).toBe('too_large');
    expect(code(() => readDocx(docx('', { files: { 'word/media/big.png': new Uint8Array(20 * 1024 * 1024 + 1) } })))).toBe('too_large');
    const total: Zippable = {};
    for (let i = 0; i < 4; i++) total[`word/media/p${i}.png`] = new Uint8Array(16 * 1024 * 1024);
    expect(code(() => readDocx(docx('', { files: total })))).toBe('too_large');
    expect(code(() => importWordFile(strToU8('nope'), { bankId: 1 }))).toBe('not_docx');
  });

  it('reads a document whose namespace uses another prefix', () => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const bytes = docx('', { files: { 'word/document.xml': strToU8(`<x:document xmlns:x="${W}"><x:body><x:p><x:r><x:t>مرحبًا</x:t></x:r></x:p></x:body></x:document>`) } });
    expect(readDocx(bytes).paragraphs[0]!.runs).toMatchObject([{ kind: 'text', text: 'مرحبًا' }]);
  });
});

describe('wordToQuestions: questions and choices', () => {
  it('Word-numbered Arabic questions with lettered sub-level choices; the key by bold and by «الإجابة: ب»', () => {
    const res = run([
      p(t('أسئلة الوحدة الأولى')),
      p(t('ما عاصمة مصر؟'), num(1)),
      p(t('الإسكندرية'), num(1, 1)),
      p(t('القاهرة', BOLD), num(1, 1)),
      p(t('أسوان'), num(1, 1)),
      p(t('كم يساوي ٢ + ٢؟'), num(1)),
      p(t('3'), num(1, 1)),
      p(t('4'), num(1, 1)),
      p(t('الإجابة: ب')),
    ].join(''), { numbering: true });
    expect(res.questions).toHaveLength(2);
    const [q1, q2] = res.questions as [WordQuestion, WordQuestion];
    expect(q1).toMatchObject({ index: 1, number: 1, issues: [], images: [] });
    expect(q1.write).toMatchObject({ bankId: 7, type: 'mcq_single', answer: { correct: ['c2'] }, points: 1, explanation: null });
    expect(q1.write.scoring).toBeUndefined();
    expect(plain(q1.write.stem)).toBe('ما عاصمة مصر؟');
    expect(choiceTexts(q1)).toEqual(['الإسكندرية', 'القاهرة', 'أسوان']);
    expect(q1.write.choices.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    // the key's bold is kept
    expect(q1.write.choices[1]!.doc.content[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'القاهرة', marks: [{ type: 'bold' }] }] });
    expect(q2).toMatchObject({ index: 2, number: 2, issues: [] });
    expect(q2.write.answer).toEqual({ correct: ['c2'] });
    expect(plain(q2.write.stem)).toBe('كم يساوي ٢ + ٢؟');
  });

  it('typed «1-» / «2)» / «٣.» questions with «أ)» choices; the key by a `*` before or after the choice', () => {
    const res = run(lines(
      '1- ما ناتج 5 × 3؟', 'أ) 8', 'ب) 15*', 'ج) 2',
      '2) أكبر كوكب في المجموعة الشمسية هو:', '*أ) المشتري', 'ب) زحل',
      '٣. أي مما يلي من الثدييات؟', 'أ - الحوت', 'ب - القرش', 'ج - * الدلفين',
    ));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), choiceTexts(q), q.write.type, q.write.answer, q.issues])).toEqual([
      [1, 'ما ناتج 5 × 3؟', ['8', '15', '2'], 'mcq_single', { correct: ['c2'] }, []],
      [2, 'أكبر كوكب في المجموعة الشمسية هو:', ['المشتري', 'زحل'], 'mcq_single', { correct: ['c1'] }, []],
      [3, 'أي مما يلي من الثدييات؟', ['الحوت', 'القرش', 'الدلفين'], 'mcq_single', { correct: ['c3'] }, []],
    ]);
  });

  it('«(أ)», «a)», «(a)» and «A.» markers; «Answer: B» and «الإجابة الصحيحة: ب»', () => {
    const res = run(lines(
      'س1: Which number is prime?', '(a) 4', '(b) 7', '(c) 9', 'Answer: B',
      'سؤال 2: أين يقع نهر النيل؟', '(أ) آسيا', '(ب) أفريقيا', 'الإجابة الصحيحة: (ب)',
      'Q3. Water boils at', 'A. 90 °C', 'B. 100 °C', 'Answer: b',
      'س ٤: عاصمة فرنسا هي', 'أ ـ لندن', 'ب ـ باريس', 'الإجابة: ب',
    ));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), choiceTexts(q), q.write.answer])).toEqual([
      [1, 'Which number is prime?', ['4', '7', '9'], { correct: ['c2'] }],
      [2, 'أين يقع نهر النيل؟', ['آسيا', 'أفريقيا'], { correct: ['c2'] }],
      [3, 'Water boils at', ['90 °C', '100 °C'], { correct: ['c2'] }],
      [4, 'عاصمة فرنسا هي', ['لندن', 'باريس'], { correct: ['c2'] }],
    ]);
    expect(res.questions.every((q) => q.issues.length === 0)).toBe(true);
  });

  it('several choices on one line (spaces or tabs) are split; the key by highlighting', () => {
    const res = run([
      p(t('1- ناتج 2 + 3 =')),
      p(t('أ) 4   ') + t('ب) 5', HIGHLIGHT) + t('   ج) 6') + TAB + t('د) 7')),
      p(t('2- What is H2O?')),
      p(t('a) water   b) salt*   c) sugar')),
      p(t('3- اختر العدد الزوجي:  أ) 3   ب) 8   ج) 5')),
      p(t('الإجابة: ب')),
    ].join(''));
    expect(res.questions.map((q) => [plain(q.write.stem), choiceTexts(q), q.write.answer])).toEqual([
      ['ناتج 2 + 3 =', ['4', '5', '6', '7'], { correct: ['c2'] }],
      ['What is H2O?', ['water', 'salt', 'sugar'], { correct: ['c2'] }],
      ['اختر العدد الزوجي:', ['3', '8', '5'], { correct: ['c2'] }],
    ]);
  });

  it('choices typed one per line with soft breaks; a soft break inside a stem stays a hard break', () => {
    const res = run([
      p(t('1- السطر الأول') + BR + t('والسطر الثاني من السؤال') + BR + t('أ) الأولى') + BR + t('ب) الثانية*')),
    ].join(''));
    const q = res.questions[0]!;
    expect(q.write.stem.content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'السطر الأول' }, { type: 'hardBreak' }, { type: 'text', text: 'والسطر الثاني من السؤال' }] }]);
    expect(choiceTexts(q)).toEqual(['الأولى', 'الثانية']);
    expect(q.write.answer).toEqual({ correct: ['c2'] });
  });

  it('lines between the question and its first choice continue the stem; the explanation follows the choices', () => {
    const res = run(lines(
      '1- إذا كان:', 'س = 5', 'ص = 3', 'فإن س + ص تساوي:', 'أ) 8*', 'ب) 2', 'الشرح: نجمع العددين', 'فيكون الناتج 8',
      '2- سؤال تالٍ', 'أ) نعم*', 'ب) لا', 'التفسير - لأنه كذلك',
    ));
    const [q1, q2] = res.questions as [WordQuestion, WordQuestion];
    expect(plain(q1.write.stem)).toBe('إذا كان: | س = 5 | ص = 3 | فإن س + ص تساوي:');
    expect(q1.write.explanation && plain(q1.write.explanation)).toBe('نجمع العددين | فيكون الناتج 8');
    expect(q2.write.explanation && plain(q2.write.explanation)).toBe('لأنه كذلك');
  });

  it('choice lists in Word letter formats at level 0 (restarted per question); the key letter read against the list', () => {
    const res = run([
      p(t('1- السؤال الأول')),
      p(t('خيار أول'), num(2)), p(t('خيار ثانٍ'), num(2)), p(t('خيار ثالث'), num(2)),
      p(t('الإجابة: ج')),
      p(t('2- السؤال الثاني')),
      p(t('الشمال'), num(3)), p(t('الجنوب', BOLD), num(3)),
    ].join(''), { numbering: true });
    expect(res.questions.map((q) => [choiceTexts(q), q.write.answer, q.issues])).toEqual([
      [['خيار أول', 'خيار ثانٍ', 'خيار ثالث'], { correct: ['c3'] }, []],
      [['الشمال', 'الجنوب'], { correct: ['c2'] }, []],
    ]);
  });
});

describe('wordToQuestions: «1-» as a choice or as a question', () => {
  it('under a «س» question, «1-» / «2-» lines are its choices; «الإجابة: 2» picks the second', () => {
    const res = run(lines('س1: ما عاصمة مصر؟', '1- الإسكندرية', '2- القاهرة', '3- أسوان', 'الإجابة: 2', 'س2: ما لون السماء؟', '1) زرقاء*', '2) خضراء'));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), choiceTexts(q), q.write.answer])).toEqual([
      [1, 'ما عاصمة مصر؟', ['الإسكندرية', 'القاهرة', 'أسوان'], { correct: ['c2'] }],
      [2, 'ما لون السماء؟', ['زرقاء', 'خضراء'], { correct: ['c1'] }],
    ]);
  });

  it('under a Word-numbered question, typed «1-» lines are its choices; the next Word-numbered paragraph is the next question', () => {
    const res = run([
      p(t('أكبر قارة هي'), num(1)), p(t('1- أفريقيا')), p(t('2- آسيا*')),
      p(t('أصغر قارة هي'), num(1)), p(t('1- أستراليا*')), p(t('2- أوروبا')),
    ].join(''), { numbering: true });
    expect(res.questions.map((q) => [q.number, choiceTexts(q), q.write.answer])).toEqual([
      [1, ['أفريقيا', 'آسيا'], { correct: ['c2'] }],
      [2, ['أستراليا', 'أوروبا'], { correct: ['c1'] }],
    ]);
  });

  it('a «س» instruction followed by «1-» lines with lettered choices: the heading is dropped, each «1-» is a question', () => {
    const res = run(lines(
      'س1: اختر الإجابة الصحيحة مما يأتي:',
      '1- عاصمة مصر هي', 'أ) القاهرة*', 'ب) الجيزة',
      '2- عاصمة السعودية هي', 'أ) جدة', 'ب) الرياض*',
    ));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), choiceTexts(q), q.write.answer])).toEqual([
      [1, 'عاصمة مصر هي', ['القاهرة', 'الجيزة'], { correct: ['c1'] }],
      [2, 'عاصمة السعودية هي', ['جدة', 'الرياض'], { correct: ['c2'] }],
    ]);
  });

  it('a one-line «س» instruction makes its «1-» lines questions even without lettered choices', () => {
    const res = run(lines('س2: أجب عما يأتي:', '1- اذكر اسم أكبر محيط.', '2- اذكر اسم أطول نهر.'));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), q.issues])).toEqual([
      [1, 'اذكر اسم أكبر محيط.', ['no_choices', 'no_key']],
      [2, 'اذكر اسم أطول نهر.', ['no_choices', 'no_key']],
    ]);
  });

  it('under a typed «1-» question, a typed «2-» line is always the next question', () => {
    const res = run(lines('1- السؤال الأول', '2- السؤال الثاني', 'أ) الأول*', 'ب) الثاني'));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), choiceTexts(q)])).toEqual([
      [1, 'السؤال الأول', []],
      [2, 'السؤال الثاني', ['الأول', 'الثاني']],
    ]);
    expect(res.questions[0]!.issues).toEqual(['no_choices', 'no_key']);
  });
});

describe('wordToQuestions: real-world layouts', () => {
  it('mirrored parentheses from the Arabic keyboard («أ(», «)ب(») and «ج/» markers', () => {
    const res = run(lines('1- عاصمة مصر هي', 'أ( القاهرة*', ')ب( الجيزة', 'ج/ أسوان'));
    expect(choiceTexts(res.questions[0]!)).toEqual(['القاهرة', 'الجيزة', 'أسوان']);
    expect(res.questions[0]!.write.answer).toEqual({ correct: ['c1'] });
  });

  it('«السؤال الأول:» / «السؤال الثاني:» headings over numbered questions; «أولاً:» ends a question', () => {
    const res = run(lines(
      'السؤال الأول: ضع علامة (√) أو (×):',
      '1- النحاس موصل جيد للكهرباء.  (    )',
      '2- الخشب موصل جيد للكهرباء.  (    )',
      'السؤال الثاني: اختر الإجابة الصحيحة:',
      '1- وحدة قياس القوة هي', 'أ) النيوتن*', 'ب) الجول',
      'أولاً: الأسئلة المقالية',
      'س5: علل: يصدأ الحديد.',
      'الإجابات: 1- صح، 2- خطأ',
    ));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), q.write.type, q.write.answer])).toEqual([
      [1, 'النحاس موصل جيد للكهرباء.', 'true_false', { value: true }],
      [2, 'الخشب موصل جيد للكهرباء.', 'true_false', { value: false }],
      [1, 'وحدة قياس القوة هي', 'mcq_single', { correct: ['c1'] }],
      [5, 'علل: يصدأ الحديد.', 'mcq_single', { correct: [] }],
    ]);
  });

  it('an answer list after each section goes to that section\'s questions', () => {
    const res = run(lines(
      'س1: اختر الإجابة الصحيحة:',
      '1- الأول', 'أ) 1', 'ب) 2',
      '2- الثاني', 'أ) 1', 'ب) 2',
      'الإجابات: 1- ب، 2- أ',
      'س2: اختر الإجابة الصحيحة:',
      '1- الثالث', 'أ) 1', 'ب) 2',
      '2- الرابع', 'أ) 1', 'ب) 2',
      'الإجابات: 1- أ، 2- ب',
    ));
    expect(res.questions.map((q) => [plain(q.write.stem), q.write.answer])).toEqual([
      ['الأول', { correct: ['c2'] }], ['الثاني', { correct: ['c1'] }], ['الثالث', { correct: ['c1'] }], ['الرابع', { correct: ['c2'] }],
    ]);
  });

  it('choices laid out in a table', () => {
    const res = run(lines('1- أي الأعداد أولي؟') + table([['أ) 4', 'ب) 6'], ['ج) 7*', 'د) 9']]));
    expect(choiceTexts(res.questions[0]!)).toEqual(['4', '6', '7', '9']);
    expect(res.questions[0]!.write.answer).toEqual({ correct: ['c3'] });
  });

  it('«f (x)» at the end of a line is a formula, not a true / false mark', () => {
    const res = run(lines('1- Find the derivative of f (x)', '= 3x + 1', 'a) 3*', 'b) 1'));
    expect(plain(res.questions[0]!.write.stem)).toBe('Find the derivative of f (x) | = 3x + 1');
    expect(res.questions[0]!.write.type).toBe('mcq_single');
  });

  it('a fill-in blank «(......)» stays in an MCQ stem; numbered choices still attach', () => {
    const res = run(lines('س1: عاصمة مصر هي (..........)', '1- القاهرة*', '2- الجيزة'));
    expect(plain(res.questions[0]!.write.stem)).toBe('عاصمة مصر هي (..........)');
    expect(choiceTexts(res.questions[0]!)).toEqual(['القاهرة', 'الجيزة']);
  });

  it('a multi-answer question keyed by stars; an explanation whose lines look like choices', () => {
    const res = run(lines('1- أي مما يلي أعداد زوجية؟', 'أ) 2*', 'ب) 3', 'ج) 4*', 'الشرح:', 'أ) 2 يقبل القسمة على 2', 'ج) 4 كذلك', '2- التالي', 'أ) س*', 'ب) ص'));
    const [q1, q2] = res.questions as [WordQuestion, WordQuestion];
    expect(q1.write).toMatchObject({ type: 'mcq_multi', answer: { correct: ['c1', 'c3'] }, scoring: { mode: 'all_or_nothing' } });
    expect(q1.write.explanation && plain(q1.write.explanation)).toBe('أ) 2 يقبل القسمة على 2 | ج) 4 كذلك');
    expect(choiceTexts(q2)).toEqual(['س', 'ص']);
  });
});

describe('wordToQuestions: answer lists and tables', () => {
  const four = (n: number, stem: string): string[] => [`${n}- ${stem}`, 'أ) أ1', 'ب) ب1', 'ج) ج1', 'د) د1'];

  it('«الإجابات: 1-ب، 2-د» with continuation lines; several letters → mcq_multi', () => {
    const res = run(lines(...four(1, 'س'), ...four(2, 'ص'), ...four(3, 'ع'), 'الإجابات: 1-ب، 2-د', '3- أ، ج'));
    expect(res.questions.map((q) => [q.write.type, q.write.answer, q.write.scoring])).toEqual([
      ['mcq_single', { correct: ['c2'] }, undefined],
      ['mcq_single', { correct: ['c4'] }, undefined],
      ['mcq_multi', { correct: ['c1', 'c3'] }, { mode: 'all_or_nothing' }],
    ]);
    expect(res.questions.every((q) => q.issues.length === 0)).toBe(true);
  });

  it('a bare answer line «1- ب   2- ج» after the questions', () => {
    const res = run(lines(...four(1, 'س'), ...four(2, 'ص'), '1- ب   2- ج'));
    expect(res.questions.map((q) => q.write.answer)).toEqual([{ correct: ['c2'] }, { correct: ['c3'] }]);
  });

  it('an answer table with a «السؤال» / «الإجابة» header row', () => {
    const res = run(lines(...four(1, 'س'), ...four(2, 'ص')) + table([['السؤال', 'الإجابة'], ['1', 'ج'], ['2', 'أ، د']]));
    expect(res.questions.map((q) => [q.write.type, q.write.answer])).toEqual([
      ['mcq_single', { correct: ['c3'] }],
      ['mcq_multi', { correct: ['c1', 'c4'] }],
    ]);
  });

  it('an answer table in rows (numbers over letters, no header) and in a header column', () => {
    const rows = run(lines(...four(1, 'س'), ...four(2, 'ص')) + table([['1', '2'], ['د', 'ب']]));
    expect(rows.questions.map((q) => q.write.answer)).toEqual([{ correct: ['c4'] }, { correct: ['c2'] }]);
    const cols = run(lines(...four(1, 'س'), ...four(2, 'ص')) + table([['رقم السؤال', '1', '2'], ['الإجابة', 'أ', 'ج']]));
    expect(cols.questions.map((q) => q.write.answer)).toEqual([{ correct: ['c1'] }, { correct: ['c3'] }]);
  });

  it('a data table inside a question is content, not a key', () => {
    const res = run(lines('1- من الجدول، ما قيمة ص عندما س = 2؟') + table([['س', 'ص'], ['1', '3'], ['2', '5']]) + lines('أ) 3', 'ب) 5*'));
    const q = res.questions[0]!;
    expect(plain(q.write.stem)).toBe('من الجدول، ما قيمة ص عندما س = 2؟ | س | ص | 1 | 3 | 2 | 5');
    expect(q.write.answer).toEqual({ correct: ['c2'] });
  });
});

describe('wordToQuestions: true / false', () => {
  it('two choices «صح / خطأ», «√ / ×», «True / False», «نعم / لا» → true_false with no choices', () => {
    const res = run([
      p(t('1- الشمس كوكب.')), p(t('أ) صح')), p(t('ب) خطأ*')),
      p(t('2- الماء سائل.')), p(t('أ) √')), p(t('ب) ×')), p(t('الإجابة: أ')),
      p(t('3- The Earth is flat.')), p(t('a) True')), p(t('b) ') + t('False', BOLD)),
      p(t('4- الحديد فلز.')), p(t('أ) صواب')), p(t('ب) خطأ')), p(t('الإجابة: صواب')),
      p(t('5- هل القمر نجم؟')), p(t('أ) نعم')), p(t('ب) لا', HIGHLIGHT)),
    ].join(''));
    expect(res.questions.map((q) => [q.write.type, q.write.choices, q.write.answer, q.issues])).toEqual([
      ['true_false', [], { value: false }, []],
      ['true_false', [], { value: true }, []],
      ['true_false', [], { value: false }, []],
      ['true_false', [], { value: true }, []],
      ['true_false', [], { value: false }, []],
    ]);
  });

  it('statements ending with «( )» under a heading, keyed by an answer list or by the mark itself', () => {
    const res = run(lines(
      'س1: ضع علامة (√) أمام العبارة الصحيحة وعلامة (×) أمام العبارة الخطأ:',
      '1- الماء يغلي عند 100 درجة.   (    )',
      '2- القمر نجم.   (    )',
      '3- الأرض كروية.   ( √ )',
      '4- ( × ) الشمس تدور حول الأرض.',
      'الإجابات: 1- صح، 2- خطأ',
    ));
    expect(res.questions.map((q) => [q.number, plain(q.write.stem), q.write.type, q.write.answer, q.issues])).toEqual([
      [1, 'الماء يغلي عند 100 درجة.', 'true_false', { value: true }, []],
      [2, 'القمر نجم.', 'true_false', { value: false }, []],
      [3, 'الأرض كروية.', 'true_false', { value: true }, []],
      [4, 'الشمس تدور حول الأرض.', 'true_false', { value: false }, []],
    ]);
  });

  it('a «( )» statement without any key is reported', () => {
    const res = run(lines('1- الحديد يصدأ.  (   )'));
    expect(res.questions[0]).toMatchObject({ write: { type: 'true_false', answer: { value: true } }, issues: ['no_key'] });
  });
});

describe('wordToQuestions: images and formulas', () => {
  it('an image in the stem and in a choice: placeholders and their paths', () => {
    const res = run([
      p(t('1- ما اسم الشكل التالي؟')),
      p(image()),
      p(t('أ) ') + image()),
      p(t('ب) دائرة*')),
    ].join(''));
    const q = res.questions[0]!;
    expect(q.images).toEqual([
      { target: 'word/media/image1.png', at: 'stem.content.1' },
      { target: 'word/media/image1.png', at: 'choices.0.doc.content.0' },
    ]);
    expect(q.write.stem.content[1]).toEqual({ type: 'image', attrs: { mediaId: 0, alt: WORD_IMAGE_ALT, width: 'auto' } });
    expect(q.write.choices[0]!.doc.content).toEqual([{ type: 'image', attrs: { mediaId: 0, alt: WORD_IMAGE_ALT, width: 'auto' } }]);
    // every `at` points at a placeholder
    for (const im of q.images) {
      const node = im.at.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], q.write) as { type: string; attrs: { mediaId: number } };
      expect(node).toMatchObject({ type: 'image', attrs: { mediaId: 0 } });
    }
    expect(q.issues).toEqual([]);
  });

  it('an EMF image or a missing one is unreadable (counted, reported, left out)', () => {
    const res = run(lines('1- الشكل:') + p(image('rIdEmf') + image('rIdNope')) + lines('أ) س*', 'ب) ص'));
    expect(res.unreadableImages).toBe(2);
    expect(res.questions[0]!.issues).toEqual(['image_unreadable']);
    expect(res.questions[0]!.images).toEqual([]);
  });

  it('inline and display equations → inlineMath / blockMath', () => {
    const res = run([
      p(t('1- إذا كانت ') + math(msup(mr('x'), mr('2'))) + t(' = 4 فإن:')),
      p(mathPara(mr('x=±') + `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${mr('4')}</m:e></m:rad>`)),
      p(t('أ) ') + math(mr('x=2'))),
      p(t('ب) ') + math(mr('x=±2')) + t(' *')),
    ].join(''));
    const q = res.questions[0]!;
    expect(q.write.stem.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'إذا كانت ' }, { type: 'inlineMath', attrs: { latex: 'x^{2}' } }, { type: 'text', text: ' = 4 فإن:' }] },
      { type: 'blockMath', attrs: { latex: 'x=\\pm\\sqrt{4}' } },
    ]);
    expect(q.write.choices.map((c) => c.doc.content)).toEqual([
      [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: 'x=2' } }] }],
      [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: 'x=\\pm 2' } }] }],
    ]);
    expect(q.write.answer).toEqual({ correct: ['c2'] });
    expect(q.issues).toEqual([]);
  });

  it('a MathType object is counted and reported, with the marker in place', () => {
    const res = run([p(t('1- احسب ') + mathType()), p(t('أ) ') + mathType('Equation.3')), p(t('ب) 2')), p(t('الإجابة: أ'))].join(''));
    expect(res.mathType).toBe(2);
    const q = res.questions[0]!;
    expect(q.issues).toEqual(['mathtype']);
    expect(plain(q.write.stem)).toBe(`احسب ${OMML_UNSUPPORTED_TEXT}`);
    expect(choiceTexts(q)).toEqual([OMML_UNSUPPORTED_TEXT, '2']);
  });

  it('an unsupported OMML element: the marker in place, reported and counted', () => {
    const res = run([p(t('1- بسّط ') + math(mr('x+') + '<m:foo><m:e>' + mr('y') + '</m:e></m:foo>') + t(' ثم احسب')), p(t('أ) 1*')), p(t('ب) 2'))].join(''));
    expect(res.unsupportedMath).toBe(1);
    expect(res.questions[0]!.issues).toEqual(['math_unsupported']);
    expect(plain(res.questions[0]!.write.stem)).toBe(`بسّط ${OMML_UNSUPPORTED_TEXT} ثم احسب`);
  });

  it('marks: bold, italic, underline, subscript and superscript are kept; whitespace collapsed and trimmed', () => {
    const res = run([
      p(t('1-   صيغة ') + t('الماء', BOLD) + t('  هي  ') + t('H') + t('2', '<w:vertAlign w:val="subscript"/>') + t('O، و') + t('س', '<w:i/>') + t('2', '<w:vertAlign w:val="superscript"/>') + t(' ') + t('مهم', '<w:u w:val="single"/>') + t('   ')),
      p(t('أ) صح*')), p(t('ب) لا أعرف')),
    ].join(''));
    expect(res.questions[0]!.write.stem.content).toEqual([{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'صيغة ' }, { type: 'text', text: 'الماء', marks: [{ type: 'bold' }] }, { type: 'text', text: ' هي H' },
        { type: 'text', text: '2', marks: [{ type: 'subscript' }] }, { type: 'text', text: 'O، و' }, { type: 'text', text: 'س', marks: [{ type: 'italic' }] },
        { type: 'text', text: '2', marks: [{ type: 'superscript' }] }, { type: 'text', text: ' ' }, { type: 'text', text: 'مهم', marks: [{ type: 'underline' }] },
      ],
    }]);
  });
});

describe('wordToQuestions: issues', () => {
  it('no key, no choices, one choice, an unknown key letter, an empty stem, too many choices', () => {
    const many = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي', 'ك'].map((l, i) => `${l}) خيار ${i + 1}`);
    const res = run(lines(
      '1- سؤال بلا إجابة', 'أ) 1', 'ب) 2',
      '2- سؤال بلا اختيارات',
      '3- سؤال باختيار واحد', 'أ) وحيد*',
      '4- سؤال بحرف غير موجود', 'أ) 1', 'ب) 2', 'الإجابة: د',
      '5-', 'أ) بلا نص سؤال*', 'ب) خيار',
      '6- سؤال طويل', ...many, 'الإجابة: ب',
    ));
    expect(res.questions.map((q) => [q.number, q.issues])).toEqual([
      [1, ['no_key']],
      [2, ['no_choices', 'no_key']],
      [3, ['one_choice']],
      [4, ['key_unknown_choice']],
      [5, ['empty_stem']],
      [6, ['too_many_choices']],
    ]);
    expect(res.questions[5]!.write.choices).toHaveLength(10);
    expect(res.questions[5]!.write.answer).toEqual({ correct: ['c2'] });
    expect(res.questions[3]!.write.answer).toEqual({ correct: [] });
    expect(res.questions[4]!.write.stem).toEqual({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph' }] });
  });

  it('a question still gets its best-effort write; text before the first question is ignored', () => {
    const res = run(lines('امتحان نهاية الفصل الدراسي الأول', 'الزمن: ساعتان', '1- سؤال', 'أ) الأول', 'ب) الثاني'));
    expect(res.questions).toHaveLength(1);
    expect(res.questions[0]!.write).toMatchObject({ type: 'mcq_single', answer: { correct: [] }, choices: [{ id: 'c1' }, { id: 'c2' }] });
  });

  it('«كل ما سبق» is pinned', () => {
    const res = run(lines('1- أي مما يلي فلز؟', 'أ) الحديد', 'ب) النحاس', 'ج) كل ما سبق*'));
    expect(res.questions[0]!.write.choices.map((c) => c.pinned)).toEqual([false, false, true]);
  });

  it('wordToQuestions works on readDocx output directly; an empty document has no questions', () => {
    const content = readDocx(docx(lines('1- سؤال', 'أ) الأول*', 'ب) الثاني')));
    expect(wordToQuestions(content, { bankId: 3 }).questions[0]!.write.bankId).toBe(3);
    expect(run('')).toEqual({ questions: [], mathType: 0, unsupportedMath: 0, unreadableImages: 0 });
  });
});
