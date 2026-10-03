/** Typed access to the generated Excel fixture (scripts/fixtures/make-students-xlsx.mjs). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface StudentsFixture {
  file: string;
  sheet: string;
  headerRow: number;
  headers: string[];
  columns: { index: number; header: string; field: string; manual: boolean }[];
  manualMappings: { index: number; header: string; field: string }[];
  rows: number;
  valid: number;
  invalid: number;
  invalidRows: { row: number; index: number; name: string; field: string; column: number; header: string; value: string }[];
  byGrade: Record<string, number>;
  search: {
    term: string;
    field: string;
    filterKey: string;
    groupBy: string;
    count: number;
    groups: number;
    byGrade: Record<string, number>;
    fullTextCount: number;
  };
  enroll: { groupGrade: string; names: string[]; matchingSearch: number };
  payment: { payer: string; amount: number };
  export: { count: number; names: string[] };
}

const dir = new URL('../fixtures/', import.meta.url);

export const STUDENTS_XLSX = fileURLToPath(new URL('students.xlsx', dir));

export const STUDENTS: StudentsFixture = JSON.parse(readFileSync(new URL('students-expected.json', dir), 'utf8')) as StudentsFixture;
