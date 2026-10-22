/**
 * The Word (.docx) question import (L-Q2; docs/PHASE9-LMS-PLAN.md §8.8), parsed in the browser. Lazy-load this
 * folder (it pulls fflate and the shared content checks): `const { importWordFile } = await import('…/word-import')`.
 *
 *   importWordFile(bytes, {bankId}) → WordImportResult: the questions as writes with their issues and image
 *   placeholders, and the file's counts (MathType objects, unsupported formulas, unreadable images). Throws a
 *   WordImportError (`not_docx` | `too_large` | `unreadable`) when the file cannot be read at all.
 *
 * Nothing is saved here: the review screen shows the questions, uploads each `images[].target` from
 * `readDocx(bytes).media` and replaces the `mediaId: 0` node at `images[].at`, then saves through the API.
 */
import { readDocx, WordImportError } from './docx';
import { wordToQuestions, type WordImportResult } from './word-questions';

export { readDocx, WordImportError, WORD_IMPORT_LIMITS, formatListNumber } from './docx';
export type { DocxContent, DocxMedia, DocxNumbering, DocxParagraph, DocxRun, DocxTextRun, WordImportErrorCode } from './docx';
export { ommlToLatex, OMML_UNSUPPORTED_TEXT } from './omml';
export type { OmmlLatex } from './omml';
export { wordToQuestions, WORD_IMAGE_ALT } from './word-questions';
export type { WordImportResult, WordIssue, WordQuestion } from './word-questions';
export { parseXml, XmlError, XML_LIMITS } from './xml';
export type { XmlElement, XmlNode } from './xml';

/** Read a .docx file and turn it into question writes. Throws WordImportError. */
export function importWordFile(bytes: Uint8Array, o: { bankId: number }): WordImportResult {
  const content = readDocx(bytes);
  try {
    return wordToQuestions(content, o);
  } catch (e) {
    throw new WordImportError('unreadable', e instanceof Error ? e.message : 'unreadable document');
  }
}
