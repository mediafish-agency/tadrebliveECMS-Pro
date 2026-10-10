/**
 * The signup → center handoff on the center's sign-in page (docs/SAAS-DESIGN.md §5.4 step 5): reading the
 * `#handoff=` fragment and removing it at once, and the mobile number a sign-in link may prefill. Pure functions
 * (login.page.handoff.spec.ts), kept out of app.config's imports so the initial bundle does not grow.
 */
import { HANDOFF_FRAGMENT, e164ToLocal, normalizeEgMobile, type Lang } from '@ecms/shared';

/** A signed JWT (three base64url parts), as the handoff token is; anything else is not worth a request. */
export const HANDOFF_TOKEN_RE = /^[A-Za-z0-9_-]{8,1024}\.[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,1024}$/;

export interface HandoffFragment {
  /** the fragment carried `handoff=` (a sign-in to attempt), not only a phone to prefill */
  handoff: boolean;
  /** the single-use handoff token; null when there was none, or the fragment held something that cannot be one */
  token: string | null;
  /** the owner's mobile in local form (01XXXXXXXXX) for the fallback sign-in, when the fragment carried a valid one */
  phone: string | null;
  /** the signup wizard's language (`lang=ar|en`), shown at once on this new origin; null when absent or anything else */
  lang: Lang | null;
}

/**
 * The signup → center handoff (docs/SAAS-DESIGN.md §5.4 step 5): the wizard's «الدخول إلى مركزك» opens
 * `https://<slug>.<base>/admin/login#handoff=<token>&phone=<mobile>&lang=<ar|en>` (or `#phone=<mobile>&lang=…` when no
 * handoff could be issued: the sign-in form prefilled). The fragment never reaches a server or a log; this reads it and
 * IMMEDIATELY removes it from the address bar and the history entry (`history.replaceState`), before any request, so the
 * token can be neither bookmarked, shared, synced nor reused from the back button. Returns null (and changes nothing)
 * when the URL has none of `handoff`, `phone` and `lang` in its fragment.
 */
export function takeHandoffFragment(
  loc: Pick<Location, 'hash' | 'pathname' | 'search'> = location,
  hist: Pick<History, 'replaceState' | 'state'> = history,
): HandoffFragment | null {
  const hash = loc.hash.startsWith('#') ? loc.hash.slice(1) : loc.hash;
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const handoff = params.has(HANDOFF_FRAGMENT);
  if (!handoff && !params.has('phone') && !params.has('lang')) return null;
  hist.replaceState(hist.state, '', `${loc.pathname}${loc.search}`);
  const token = params.get(HANDOFF_FRAGMENT) ?? '';
  const lang = params.get('lang');
  return {
    handoff, token: HANDOFF_TOKEN_RE.test(token) ? token : null, phone: loginPhone(params.get('phone')), lang: lang === 'ar' || lang === 'en' ? lang : null,
  };
}

/** A mobile number to prefill the center sign-in with (`?phone=` or the handoff fragment): local digits, or null. */
export function loginPhone(raw: string | null | undefined): string | null {
  const e164 = normalizeEgMobile(raw);
  return e164 ? e164ToLocal(e164) : null;
}
