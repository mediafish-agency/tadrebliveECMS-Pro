#!/usr/bin/env node
/**
 * Generates the Excel fixture used by the e2e import flow:
 *   e2e/fixtures/students.xlsx          30 students, Arabic shuffled headers, 1 invalid phone, 2 unmapped headers
 *   e2e/fixtures/students-expected.json counts the e2e (and packages/shared/test) assert against
 *
 * Usage:  node scripts/fixtures/make-students-xlsx.mjs
 * Needs @ecms/shared built (npm run build:shared) — the same validators the API uses decide what is valid,
 * and the script refuses to write a fixture whose traps are not exactly the intended ones.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { normalizeArabic, normalizeEgMobile, normalizeEgPhone, normalizeHeader, studentModel, suggestMapping } from '@ecms/shared';
import { COLUMNS, GRADE_CANONICAL, SCENARIO, STUDENTS } from './students-data.mjs';

const OUT_DIR = new URL('../../e2e/fixtures/', import.meta.url);
const XLSX_NAME = 'students.xlsx';
const SHEET_NAME = 'الطلاب';
const HEADER_ROW = 1;

/* ------------------------------------------------------------------ validation (mirrors import coercion) */

const selectionAccepts = (field, raw) => {
  const options = studentModel.fields[field]?.options ?? [];
  const v = normalizeHeader(String(raw));
  return options.some((o) => [o.value, o.label.ar, o.label.en, ...(o.aliases ?? [])].some((s) => normalizeHeader(s) === v));
};

/** @returns {{ field: string, value: unknown }[]} problems of one row */
function rowProblems(s) {
  const problems = [];
  const optionalMobile = (field, value) => {
    if (value !== '' && normalizeEgMobile(value) === null) problems.push({ field, value });
  };
  if (!s.nameAr.trim()) problems.push({ field: 'nameAr', value: s.nameAr });
  optionalMobile('phone', s.phone);
  optionalMobile('whatsapp', s.whatsapp);
  if (s.guardianPhone !== '' && normalizeEgPhone(s.guardianPhone) === null) problems.push({ field: 'guardianPhone', value: s.guardianPhone });
  for (const field of ['gender', 'guardianRelation', 'governorate']) {
    if (s[field] && !selectionAccepts(field, s[field])) problems.push({ field, value: s[field] });
  }
  if (!GRADE_CANONICAL[s.grade]) problems.push({ field: 'gradeId', value: s.grade });
  return problems;
}

/** Simulates students.search_text (see apps/api/src/db/tenant.schema.ts) for the free-text search count. */
function searchText(s) {
  return normalizeArabic([s.nameAr, normalizeEgMobile(s.phone) ?? '', normalizeEgPhone(s.guardianPhone) ?? '', s.guardianName].join(' '));
}

/** The control panel's «دوّر في اسم الطالب على: …» facet: an ilike on nameAr. */
const nameMatches = (s, term) => normalizeArabic(s.nameAr).includes(term);

function fail(message) {
  console.error(`✗ fixture check failed: ${message}`);
  process.exit(1);
}

/* ------------------------------------------------------------------ build + self-check */

const headers = COLUMNS.map((c) => c.header);
const suggested = suggestMapping(studentModel, headers);
COLUMNS.forEach((c, i) => {
  const got = suggested[i]?.field ?? null;
  const want = c.manual ? null : c.field;
  if (got !== want) fail(`header «${c.header}» auto-maps to ${got}, expected ${want}`);
});

const rows = STUDENTS.map((s, index) => ({ s, index, sheetRow: HEADER_ROW + 1 + index, problems: rowProblems(s) }));
const invalid = rows.filter((r) => r.problems.length > 0);
const valid = rows.filter((r) => r.problems.length === 0);
if (rows.length !== 30) fail(`expected 30 students, got ${rows.length}`);
if (invalid.length !== 1 || invalid[0].problems.length !== 1 || invalid[0].problems[0].field !== 'phone') {
  fail(`expected exactly one invalid student phone, got ${JSON.stringify(invalid.map((r) => r.problems))}`);
}

const uniq = (values) => new Set(values).size === values.length;
if (!uniq(valid.map((r) => normalizeEgMobile(r.s.phone)))) fail('student mobiles must be unique');
if (!uniq(rows.map((r) => normalizeArabic(r.s.nameAr)))) fail('student names must be unique');

const term = normalizeArabic(SCENARIO.searchTerm);
const matching = valid.filter((r) => nameMatches(r.s, term));
const fullTextMatching = valid.filter((r) => searchText(r.s).includes(term));
if (matching.some((r) => !r.s.nameAr.includes(SCENARIO.searchTerm))) {
  fail('names matching the search term must contain it literally, so ilike with or without normalization agree');
}
const gradeOf = (r) => GRADE_CANONICAL[r.s.grade];
const countBy = (list, key) => list.reduce((acc, r) => ({ ...acc, [key(r)]: (acc[key(r)] ?? 0) + 1 }), {});

const byName = new Map(valid.map((r) => [r.s.nameAr, r]));
const enrolled = SCENARIO.enroll.map((name) => byName.get(name) ?? fail(`enroll name «${name}» is not a valid row`));
if (!SCENARIO.enroll.includes(SCENARIO.payer)) fail('the payer must be one of the enrolled students');
const enrolledMatching = enrolled.filter((r) => nameMatches(r.s, term));
if (enrolledMatching.length === 0 || enrolledMatching.length === enrolled.length) fail('enrolled students should mix search matches and non-matches');
const exported = matching.filter((r) => !SCENARIO.enroll.includes(r.s.nameAr));

/* ------------------------------------------------------------------ workbook */

const workbook = new ExcelJS.Workbook();
workbook.creator = 'ECMS Pro e2e fixtures';
workbook.created = new Date('2026-10-03T09:00:00Z');
workbook.modified = workbook.created;

const sheet = workbook.addWorksheet(SHEET_NAME, { views: [{ rightToLeft: true, state: 'frozen', ySplit: HEADER_ROW }] });
sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: Math.max(14, c.header.length + 6) }));
sheet.getRow(HEADER_ROW).font = { bold: true };
sheet.getRow(HEADER_ROW).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F1' } };
for (const s of STUDENTS) {
  // blank answers stay truly empty cells, like a hand-filled sheet
  sheet.addRow(Object.fromEntries(COLUMNS.map((c) => [c.key, s[c.key] === '' ? null : s[c.key]])));
}
// numeric phone cells keep Excel's typical "lost leading zero" look
sheet.getColumn('phone').numFmt = '0';

/* ------------------------------------------------------------------ expected counts */

const expected = {
  generatedBy: 'scripts/fixtures/make-students-xlsx.mjs',
  file: XLSX_NAME,
  sheet: SHEET_NAME,
  headerRow: HEADER_ROW,
  headers,
  columns: COLUMNS.map((c, index) => ({ index, header: c.header, field: c.field, manual: Boolean(c.manual) })),
  manualMappings: COLUMNS.flatMap((c, index) => (c.manual ? [{ index, header: c.header, field: c.field }] : [])),
  rows: rows.length,
  valid: valid.length,
  invalid: invalid.length,
  invalidRows: invalid.map((r) => {
    const { field, value } = r.problems[0];
    const column = COLUMNS.findIndex((c) => c.field === field);
    return { row: r.sheetRow, index: r.index, name: r.s.nameAr, field, column, header: COLUMNS[column].header, value: String(value) };
  }),
  byGrade: countBy(valid, gradeOf),
  search: {
    term: SCENARIO.searchTerm,
    /** «دوّر في اسم الطالب على: محمد» — the facet the e2e uses */
    field: 'nameAr',
    filterKey: SCENARIO.filterKey,
    groupBy: SCENARIO.groupByField,
    count: matching.length,
    groups: Object.keys(countBy(matching, gradeOf)).length,
    byGrade: countBy(matching, gradeOf),
    /** free-text search over search_text (name, guardian name, phones, …) for reference */
    fullTextCount: fullTextMatching.length,
  },
  enroll: { groupGrade: SCENARIO.groupGrade, names: SCENARIO.enroll, matchingSearch: enrolledMatching.length },
  payment: { payer: SCENARIO.payer, amount: 350 },
  /** search + filter after enrolling: name matches that are still in no group */
  export: { count: exported.length, names: exported.map((r) => r.s.nameAr) },
};

await mkdir(OUT_DIR, { recursive: true });
await workbook.xlsx.writeFile(new URL(XLSX_NAME, OUT_DIR).pathname);
await writeFile(new URL('students-expected.json', OUT_DIR), JSON.stringify(expected, null, 2) + '\n', 'utf8');

console.log(
  `✓ ${XLSX_NAME}: ${expected.rows} rows (${expected.valid} valid, ${expected.invalid} invalid), ` +
    `«${expected.search.term}» → ${expected.search.count} in ${expected.search.groups} grades, export → ${expected.export.count}`,
);
