/**
 * No text a person reads says «Odoo» (owner, 2026-10-20: "don't use 'odoo' in any strings, use 'mediafish' instead").
 * The billing system is «mediafish» on every screen, page, label and message, in Arabic too («فتح في mediafish»).
 * Code keeps its names (identifiers, i18n keys, wire and error codes, env vars, DB columns, developer docs); this scans
 * only what is shown:
 *  - every value of the web translations (apps/web/public/i18n/**\/*.json — the keys are code and may say odoo);
 *  - every string of the CMS seed (apps/api/src/cms/seed/**: the public site's pages, posts, help and legal texts);
 *  - the copy deck that mirrors it (docs/design/copy/**, editor notes included);
 *  - the labels of the shared registry (`{ ar, en }` and `opt(value, ar, en)`: list columns, filters, exports, audit
 *    actions) and every `{ ar, en }` text of packages/shared/src, apps/api/src and apps/web/src (option labels, API
 *    messages, the console's inline texts).
 * Nothing is allowlisted.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const ODOO = /odoo/i;

function files(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? (name === 'node_modules' ? [] : files(p, keep)) : keep(name) ? [p] : [];
  });
}

/** [key path, text] of every string value of a JSON document. */
function jsonStrings(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => jsonStrings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => jsonStrings(v, path ? `${path}.${k}` : k));
  return [];
}

/** A text of a bilingual object (`{ ar: '…', en: '…' }`) or a label of the registry's `opt(value, ar, en)`. */
function isLabel(n: ts.Node): boolean {
  const p = n.parent;
  if (ts.isPropertyAssignment(p) && p.initializer === n) return ts.isIdentifier(p.name) && (p.name.text === 'ar' || p.name.text === 'en');
  return ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'opt' && p.arguments.indexOf(n as ts.Expression) >= 1;
}

/** [line, text] of the string literals of TypeScript source (comments are not strings); `labelsOnly` keeps isLabel. */
export function tsStrings(source: string, labelsOnly = false): [string, string][] {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true);
  const out: [string, string][] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isStringLiteral(n) || ts.isTemplateLiteralToken(n)) && (!labelsOnly || isLabel(n))) {
      out.push([`line ${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`, n.text]);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** «<file> <where>: <text>» for every text that says odoo. */
function findings(list: { file: string; texts: [string, string][] }[]): string[] {
  return list.flatMap(({ file, texts }) => texts.filter(([, t]) => ODOO.test(t)).map(([at, t]) => `${relative(ROOT, file)} ${at}: ${t}`));
}

const tsFiles = (dir: string) => files(join(ROOT, dir), (n) => n.endsWith('.ts') && !n.endsWith('.spec.ts'));

describe('no visible text says Odoo (it is «mediafish»)', () => {
  it('the scanner reads string literals and labels, not comments or codes', () => {
    const src = "// Odoo\nopt('odoo', 'من Odoo', 'In Odoo');\nconst x = { ar: 'Odoo', en: `y`, code: 'odoo' }; /* Odoo */";
    expect(tsStrings(src).map(([, t]) => t)).toEqual(['odoo', 'من Odoo', 'In Odoo', 'Odoo', 'y', 'odoo']);
    expect(tsStrings(src, true).map(([, t]) => t)).toEqual(['من Odoo', 'In Odoo', 'Odoo', 'y']);
  });

  it('the web translations (every value, both apps and languages)', () => {
    const json = files(join(ROOT, 'apps/web/public/i18n'), (n) => n.endsWith('.json'));
    expect(json.length).toBeGreaterThan(40); // the scan really finds the files
    expect(findings(json.map((file) => ({ file, texts: jsonStrings(JSON.parse(readFileSync(file, 'utf8'))) })))).toEqual([]);
  });

  it('the CMS seed (the public site) and its copy deck', () => {
    const seed = tsFiles('apps/api/src/cms/seed');
    const deck = files(join(ROOT, 'docs/design/copy'), () => true);
    expect(seed.length).toBeGreaterThan(5);
    expect(deck.length).toBeGreaterThan(10);
    expect(findings([
      ...seed.map((file) => ({ file, texts: tsStrings(readFileSync(file, 'utf8')) })),
      ...deck.map((file) => ({ file, texts: readFileSync(file, 'utf8').split('\n').map((t, i): [string, string] => [`line ${i + 1}`, t]) })),
    ])).toEqual([]);
  });

  it('the shared registry labels and every { ar, en } text of the shared package, the API and the web app', () => {
    const sources = [...tsFiles('packages/shared/src'), ...tsFiles('apps/api/src'), ...tsFiles('apps/web/src'), ...tsFiles('packages/client/src')];
    expect(sources.some((f) => f.includes('/registry/'))).toBe(true);
    // only a file that mentions odoo at all can have such a label: the others are not parsed (fast)
    const texts = (file: string) => {
      const src = readFileSync(file, 'utf8');
      return ODOO.test(src) ? tsStrings(src, true) : [];
    };
    expect(findings(sources.map((file) => ({ file, texts: texts(file) })))).toEqual([]);
  });
});
