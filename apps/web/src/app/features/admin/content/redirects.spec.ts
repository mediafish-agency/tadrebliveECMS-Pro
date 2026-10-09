import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { displayPath, redirectProblems, redirectServerErrors } from './redirects.page';

describe('redirects (the dialog\'s checks and the API\'s answers)', () => {
  it('the browser\'s own checks: required, a path for the source, a safe target, not the home page, not itself', () => {
    expect(redirectProblems({ fromPath: '', toPath: '' })).toEqual({ from: 'required', to: 'required' });
    expect(redirectProblems({ fromPath: 'old', toPath: '/pricing' })).toEqual({ from: 'invalid' });
    expect(redirectProblems({ fromPath: '/en', toPath: '/pricing' })).toEqual({ from: 'home' });
    expect(redirectProblems({ fromPath: '/old', toPath: 'http://example.com' })).toEqual({ to: 'invalid' });
    expect(redirectProblems({ fromPath: '/old', toPath: 'javascript:alert(1)' })).toEqual({ to: 'invalid' });
    expect(redirectProblems({ fromPath: '/old/', toPath: '/old' })).toEqual({ to: 'same' });
    expect(redirectProblems({ fromPath: '/مقالات/قديم', toPath: 'https://ecms.tadreb.live/blog' })).toEqual({});
  });

  it('a stored (WHATWG-serialized) path is shown as typed; a malformed escape stays as it is', () => {
    expect(displayPath('/%D9%85%D9%82%D8%A7%D9%84')).toBe('/مقال');
    expect(displayPath('https://ecms.tadreb.live/%D9%85?a=%20b')).toBe('https://ecms.tadreb.live/م?a= b');
    expect(displayPath('/bad-%E0%A4%A')).toBe('/bad-%E0%A4%A');
    expect(displayPath('/plain')).toBe('/plain');
  });

  it('the API\'s 422 issues land under their fields; anything else is a toast', () => {
    const dup = new HttpErrorResponse({
      status: 422,
      error: { code: 'validation', issues: [{ path: 'fromPath', code: 'duplicate', message: { ar: 'هذه القيمة مسجلة من قبل', en: 'This value already exists' } }] },
    });
    expect(redirectServerErrors(dup)).toEqual({ from: { ar: 'هذه القيمة مسجلة من قبل', en: 'This value already exists' } });
    const loop = new HttpErrorResponse({
      status: 422,
      error: { code: 'validation', issues: [{ path: 'toPath', code: 'redirect_cycle', message: { ar: 'حلقة', en: 'Loop' } }, { path: 'code', code: 'x', message: { ar: 'س', en: 'x' } }] },
    });
    expect(redirectServerErrors(loop)).toEqual({ to: { ar: 'حلقة', en: 'Loop' } });
    expect(redirectServerErrors(new HttpErrorResponse({ status: 403, error: { code: 'forbidden' } }))).toBeNull();
    expect(redirectServerErrors(new HttpErrorResponse({ status: 422, error: { code: 'validation', issues: [{ path: 'code', code: 'x' }] } }))).toBeNull();
    expect(redirectServerErrors(null)).toBeNull();
  });
});
