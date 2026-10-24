import '@angular/compiler'; // JIT for the partially compiled Angular packages (HttpErrorResponse)
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { quotaRefusal, upsellAction } from './lrn-quota';

describe('the «التعلّم» upsell (Phase 10, W1): an upload refused for storage, and the way out', () => {
  it('a 409 learn_quota_exceeded with B2\'s details; any other error is not one', () => {
    const e = (code: string, details?: unknown) => new HttpErrorResponse({ status: 409, error: { code, details } });
    expect(quotaRefusal(e('learn_quota_exceeded', { used: 1, reserved: 0, limit: 1, upsell: 'addon', owner: true }))).toEqual({ upsell: 'addon', owner: true });
    // B2 not merged yet: the details of Phase 9 (no upsell / owner) still read as a refusal
    expect(quotaRefusal(e('learn_quota_exceeded', { used: 1, reserved: 0, limit: 1 }))).toEqual({ upsell: null, owner: null });
    expect(quotaRefusal(e('learn_quota_exceeded'))).toEqual({ upsell: null, owner: null });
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
});
