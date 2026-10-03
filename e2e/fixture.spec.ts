/**
 * Browserless checks of the e2e building blocks: the committed Excel fixture still matches its expected
 * counts, and the URL / test-id helpers behave. Runs in milliseconds and needs no servers.
 */
import { expect, test } from '@playwright/test';
import { TID, normalizeEgMobile } from '@ecms/shared';
import { centerUrl } from './helpers/env.js';
import { STUDENTS, STUDENTS_XLSX } from './helpers/fixtures.js';
import { tidPrefix } from './helpers/ui.js';
import { readFirstSheet } from './helpers/xlsx.js';

test.describe('e2e fixtures and helpers', () => {
  test('students.xlsx matches students-expected.json', async () => {
    const sheet = await readFirstSheet(STUDENTS_XLSX);
    expect(sheet.name).toBe(STUDENTS.sheet);
    expect(sheet.rightToLeft).toBe(true);
    expect(sheet.headers).toEqual(STUDENTS.headers);
    expect(sheet.rows).toHaveLength(STUDENTS.rows);
    expect(STUDENTS.valid + STUDENTS.invalid).toBe(STUDENTS.rows);

    const phoneHeader = STUDENTS.columns.find((c) => c.field === 'phone')!.header;
    const invalidPhones = sheet.rows.filter((r) => r[phoneHeader] && normalizeEgMobile(r[phoneHeader]) === null);
    expect(invalidPhones.map((r) => r[phoneHeader])).toEqual(STUDENTS.invalidRows.map((r) => r.value));

    const nameHeader = STUDENTS.columns.find((c) => c.field === 'nameAr')!.header;
    const names = new Set(sheet.rows.map((r) => r[nameHeader]));
    for (const name of [...STUDENTS.enroll.names, ...STUDENTS.export.names]) expect(names.has(name), name).toBe(true);
  });

  test('center URLs are derived from the platform URL', () => {
    expect(centerUrl('demo', 'http://ecms.localhost:4300')).toBe('http://demo.ecms.localhost:4300');
    expect(centerUrl('nour', 'https://ecms.tadreb.live/')).toBe('https://nour.ecms.tadreb.live');
  });

  test('parameterized test ids reduce to their prefix', () => {
    expect(tidPrefix(TID.list.row)).toBe('list-row-');
    expect(tidPrefix(TID.cp.filter)).toBe('cp-filter-');
    expect(tidPrefix(TID.cp.facetRemove)).toBe('cp-facet-remove-');
  });
});
