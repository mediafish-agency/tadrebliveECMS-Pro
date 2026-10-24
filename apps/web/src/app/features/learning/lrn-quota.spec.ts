import '@angular/compiler'; // JIT for the partially compiled Angular packages (HttpErrorResponse)
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { readFileSync } from 'node:fs';
import { quotaRefusal, reservedNote, upsellAction } from './lrn-quota';

describe('the «التعلّم» upsell (Phase 10, W1): an upload refused for storage, and the way out', () => {
  it('a 409 learn_quota_exceeded with B2\'s details; any other error is not one', () => {
    const e = (code: string, details?: unknown) => new HttpErrorResponse({ status: 409, error: { code, details } });
    expect(quotaRefusal(e('learn_quota_exceeded', { used: 1, reserved: 0, limit: 1, upsell: 'addon', owner: true }))).toEqual({ upsell: 'addon', owner: true, videoReserved: 0 });
    // B2 not merged yet: the details of Phase 9 (no upsell / owner) still read as a refusal
    expect(quotaRefusal(e('learn_quota_exceeded', { used: 1, reserved: 0, limit: 1 }))).toEqual({ upsell: null, owner: null, videoReserved: 0 });
    expect(quotaRefusal(e('learn_quota_exceeded'))).toEqual({ upsell: null, owner: null, videoReserved: 0 });
    expect(quotaRefusal(e('learn_media_in_use'))).toBeNull();
    expect(quotaRefusal(new Error('PUT failed'))).toBeNull();
    expect(quotaRefusal(null)).toBeNull();
  });

  it('the owner: «زيادة المساحة» / «ترقية إلى باقة التعلّم» / «اختيار الباقة والمساحة» links, founding: contact; the others: ask the owner', () => {
    expect(upsellAction('storage', true)).toEqual({ kind: 'link', label: 'learning.storage.more', query: { change: 'storage' } });
    expect(upsellAction('upgrade', true)).toEqual({ kind: 'link', label: 'learning.storage.upgrade', query: { change: 'upgrade' } });
    expect(upsellAction('checkout', true)).toEqual({ kind: 'link', label: 'learning.storage.choose', query: null });
    expect(upsellAction('page', true)).toEqual({ kind: 'link', label: 'learning.storage.more', query: null });
    expect(upsellAction('contact', true)).toEqual({ kind: 'contact', label: 'learning.storage.contact', query: null });
    for (const t of ['storage', 'upgrade', 'upgradeStorage', 'checkout', 'contact', 'page'] as const) expect(upsellAction(t, false)).toEqual({ kind: 'askOwner', label: 'learning.storage.askOwner', query: null });
  });

  it('the second review (F2 item 6): from a refusal on Basic / in the grace — upgrade AND more space (Learning + 1 pack); a trial is told packs bought now apply from its end', () => {
    expect(upsellAction('upgradeStorage', true)).toEqual({ kind: 'link', label: 'learning.storage.upgradeMore', query: { change: 'upgrade-storage' } });
    expect(upsellAction('checkout', true, '2026-11-01')).toEqual({
      kind: 'link', label: 'learning.storage.choose', query: null, note: { key: 'learning.storage.trialPacksLater', date: '2026-11-01' },
    });
    // the staff are told to ask the owner, without the trial's note
    expect(upsellAction('checkout', false, '2026-11-01')).toEqual({ kind: 'askOwner', label: 'learning.storage.askOwner', query: null });
  });

  it('Q1: a refusal while videos being processed hold the room says how much, and that it is released when they finish', () => {
    const GiB = 1024 ** 3;
    const e = (details: unknown) => new HttpErrorResponse({ status: 409, error: { code: 'learn_quota_exceeded', details } });
    const full = quotaRefusal(e({ used: 0, reserved: 5 * GiB, limit: 5 * GiB, upsell: 'addon', owner: true, videoReserved: 5 * GiB }))!;
    expect(full).toEqual({ upsell: 'addon', owner: true, videoReserved: 5 * GiB });
    expect(reservedNote(full, 'ar')).toEqual({ key: 'learning.storage.reservedForVideos', params: { size: '5 جيجابايت' } });
    expect(reservedNote(full, 'en')).toEqual({ key: 'learning.storage.reservedForVideos', params: { size: '5 GB' } });
    expect(reservedNote({ ...full, videoReserved: 1.5 * 1024 ** 2 }, 'ar', 'arab')).toEqual({ key: 'learning.storage.reservedForVideos', params: { size: '١٫٥ ميجابايت' } });
    // nothing held by videos (or an API before Q1, or a value that is not a number): no sentence
    for (const v of [0, -1, 'x', null, undefined]) {
      const r = quotaRefusal(e({ used: 1, reserved: 0, limit: 1, videoReserved: v }))!;
      expect(r.videoReserved).toBe(0);
      expect(reservedNote(r, 'ar')).toBeNull();
    }
    // the words, both languages (the owner's: «مساحة محجوزة لفيديوهات قيد المعالجة، وتُحرَّر عند اكتمالها»), no «Odoo»
    for (const lang of ['ar', 'en']) {
      const t = (JSON.parse(readFileSync(new URL(`../../../../public/i18n/learning/${lang}.json`, import.meta.url), 'utf8')) as { storage: Record<string, string> }).storage;
      expect(t['reservedForVideos'], lang).toContain('{{size}}');
      expect(t['reservedForVideos'], lang).not.toMatch(/odoo/i);
      if (lang === 'ar') expect(t['reservedForVideos']).toMatch(/^مساحة محجوزة لفيديوهات قيد المعالجة: \{\{size\}\}، وتُحرَّر عند اكتمالها\.$/);
      else expect(t['reservedForVideos']).toMatch(/reserved for videos being processed.*released when they finish/i);
    }
  });
});
