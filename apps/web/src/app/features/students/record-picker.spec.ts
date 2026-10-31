import '@angular/compiler'; // JIT for the partially compiled Angular packages (the picker's module imports Taiga)
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { pickerEmptyLabel, pickerSearch } from './record-picker';

const failing = (status: number) => throwError(() => new HttpErrorResponse({ status, url: '/api/m/student/search' }));

describe('the record picker when a search fails', () => {
  it('no connection is not «no results»: the owner saw that on a live screen', async () => {
    const r = await firstValueFrom(pickerSearch(failing(0)));
    expect(r).toEqual({ records: [], failure: 'offline' });
    expect(pickerEmptyLabel(r.failure, 'ar')).toBe('لا يوجد اتصال. تحقّق من الشبكة وحاول مرة أخرى.');
    expect(pickerEmptyLabel(r.failure, 'en')).toBe('No connection. Check your network and try again.');
  });

  it('a gateway that cannot reach the server is no connection too', async () => {
    for (const status of [502, 503, 504]) expect((await firstValueFrom(pickerSearch(failing(status)))).failure, String(status)).toBe('offline');
  });

  it('any other failure says the search failed, and never that nothing matched or that the network is down', async () => {
    for (const status of [403, 500]) {
      const r = await firstValueFrom(pickerSearch(failing(status)));
      expect(r, String(status)).toEqual({ records: [], failure: 'failed' });
      expect(pickerEmptyLabel(r.failure, 'ar')).toBe('تعذّر البحث. حاول مرة أخرى.');
      expect(pickerEmptyLabel(r.failure, 'en')).toBe('The search failed. Try again.');
    }
  });

  it('a search that answered with nothing still says no results', async () => {
    const r = await firstValueFrom(pickerSearch(of({ records: [], total: 0 })));
    expect(r).toEqual({ records: [], failure: null });
    expect(pickerEmptyLabel(r.failure, 'ar')).toBe('لا توجد نتائج مطابقة');
    expect(pickerEmptyLabel(r.failure, 'en')).toBe('No matches');
  });

  it('a search that answered gives its records', async () => {
    expect(await firstValueFrom(pickerSearch(of({ records: [{ id: 1 }], total: 1 })))).toEqual({ records: [{ id: 1 }], failure: null });
  });
});
