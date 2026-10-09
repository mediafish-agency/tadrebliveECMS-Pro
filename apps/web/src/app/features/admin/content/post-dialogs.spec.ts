import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { slugTakenError } from './post-dialogs';

describe('slugTakenError (a new post / section whose address another one has)', () => {
  it('the engine\'s duplicate (kind, slug) row and the CMS\'s cms_slug_taken are «taken»', () => {
    const dup = new HttpErrorResponse({
      status: 422, error: { code: 'validation', issues: [{ path: 'kind', code: 'duplicate', message: { ar: 'هذه القيمة مسجلة من قبل', en: 'This value already exists' } }] },
    });
    expect(slugTakenError(dup)).toBe(true);
    expect(slugTakenError(new HttpErrorResponse({ status: 409, error: { code: 'cms_slug_taken' } }))).toBe(true);
  });

  it('other refusals are not', () => {
    expect(slugTakenError(new HttpErrorResponse({ status: 422, error: { code: 'validation', issues: [{ path: 'title', code: 'required' }] } }))).toBe(false);
    expect(slugTakenError(new HttpErrorResponse({ status: 403, error: { code: 'forbidden' } }))).toBe(false);
    expect(slugTakenError(new HttpErrorResponse({ status: 0 }))).toBe(false);
    expect(slugTakenError(null)).toBe(false);
  });
});
