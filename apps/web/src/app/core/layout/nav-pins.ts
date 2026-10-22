import { Injectable, computed, inject } from '@angular/core';
import { NOTIF_LIMITS, type NavPin } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { Toast } from '../feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { PLATFORM_MENU, TENANT_MENU, matchMenuItem, urlPath } from './menu';

/** What a page offers to pin: its URL (path + query) and a label; the icon defaults to the matching menu item's. */
export interface PinRequest {
  url: string;
  label: string;
  icon?: string | null;
}

const LIST_PATH = /^\/m\/[^/]+$/;
const ICON_NAME = /^[a-z0-9-]{1,40}$/;

/** JSON with object keys in a fixed order (a list re-encodes its `q` facets with its own key order). */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  }
  return v;
}

/** A list's `q` (base64url UTF-8 JSON facets, engine/domain/url-state.ts) in canonical form; other text as is. */
function canonicalQuery(q: string): string {
  try {
    const b64 = q.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const json = JSON.stringify(canonical(JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))));
    let out = '';
    for (const b of new TextEncoder().encode(json)) out += String.fromCharCode(b);
    return btoa(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return q;
  }
}

/**
 * The URL a pin keeps: in-app path + query, without the fragment. A list keeps its filters / order / page size
 * (`q` in canonical form, so the same filters are the same pin, `o`, `ps`) but not the page number: a pin opens on page 1.
 */
export function normalizePinUrl(url: string): string {
  const [beforeHash] = url.split('#');
  const [path, query = ''] = (beforeHash ?? '').split('?');
  const params = new URLSearchParams(query);
  if (LIST_PATH.test(path || '/')) {
    params.delete('p');
    const q = params.get('q');
    if (q) params.set('q', canonicalQuery(q));
  }
  const qs = params.toString();
  return (path || '/') + (qs ? `?${qs}` : '');
}

/** Stable short id for a pin URL (FNV-1a, base36): the API caps ids at 40 characters, URLs at 500. */
export function pinId(url: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 'p' + (h >>> 0).toString(36);
}

/** `text` cut to `max` characters, the cut marked with «…». */
export function truncateLabel(text: string, max: number = NOTIF_LIMITS.pinLabelMax): string {
  const t = text.trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}

/**
 * The label of a filtered list pin without a saved-filter name: the list title and the search bar's facet chips,
 * «الطلاب · مستمر، الصف الثالث الثانوي» («Students · Active, Grade 12» in English). No facets → the title alone.
 */
export function listPinLabel(title: string, facets: readonly string[], lang: 'ar' | 'en'): string {
  const parts = facets.map((f) => f.trim()).filter(Boolean);
  return parts.length ? `${title} · ${parts.join(lang === 'ar' ? '، ' : ', ')}` : title;
}

/** A pin for `req`, or the reason it cannot be pinned. The label keeps NOTIF_LIMITS.pinLabelMax characters («…» cut). */
export function buildPin(req: PinRequest, iconFallback: string): NavPin | 'too_long' {
  const url = normalizePinUrl(req.url);
  if (url.length > NOTIF_LIMITS.pinUrlMax) return 'too_long';
  const label = truncateLabel(req.label) || urlPath(url);
  const icon = req.icon && ICON_NAME.test(req.icon) ? req.icon : iconFallback;
  const kind = LIST_PATH.test(urlPath(url)) && new URLSearchParams(url.split('?')[1] ?? '').has('q') ? 'filter' : 'page';
  return { id: pinId(url), url, label, icon, kind };
}

/**
 * OWNER: F1. Side-menu Favorites («المفضلة»): `UserSettings.nav.pins`, at most NOTIF_LIMITS.pinsMax, in pin order.
 * Saved through UserPrefs (applied at once, then PATCH /api/settings/me; `pins` replaces the whole list).
 */
@Injectable({ providedIn: 'root' })
export class NavPins {
  private prefs = inject(UserPrefs);
  private ctx = inject(AppContext);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  /** saved pins in order, one per page: a later pin of the same canonical URL (an older, non-canonical `q`) is dropped */
  readonly pins = computed(() => {
    const seen = new Set<string>();
    return this.prefs.settings().nav.pins
      .filter((p) => {
        const url = normalizePinUrl(p.url);
        if (seen.has(url)) return false;
        seen.add(url);
        return true;
      })
      .slice(0, NOTIF_LIMITS.pinsMax);
  });

  isPinned(url: string): boolean {
    return this.pinsOf(url).length > 0;
  }

  /** the saved pins of the page at `url` (its canonical URL; normally one) */
  private pinsOf(url: string): NavPin[] {
    const norm = normalizePinUrl(url);
    return this.prefs.settings().nav.pins.filter((p) => normalizePinUrl(p.url) === norm);
  }

  /** Pins `req` (a no-op when it is already pinned). False when it cannot be pinned (a toast says why). */
  async pin(req: PinRequest): Promise<boolean> {
    const menu = this.ctx.isPlatform() ? PLATFORM_MENU : TENANT_MENU;
    const pin = buildPin(req, matchMenuItem(menu, urlPath(req.url))?.icon ?? 'file');
    if (pin === 'too_long') {
      this.toast.error({ message: this.i18n.t('nav.pinTooLong') });
      return false;
    }
    const pins = this.pins();
    if (this.isPinned(pin.url)) return true; // the same canonical URL is never pinned twice
    if (pins.length >= NOTIF_LIMITS.pinsMax) {
      this.toast.error({ message: this.i18n.t('nav.pinsFull', { max: NOTIF_LIMITS.pinsMax }) });
      return false;
    }
    await this.save([...pins, pin]);
    return true;
  }

  /** Removes a pin (and any other saved pin of the same page). */
  async unpin(id: string): Promise<void> {
    const pin = this.prefs.settings().nav.pins.find((p) => p.id === id);
    if (pin) await this.unpinUrl(pin.url);
  }

  /** Pins or unpins the page at `req.url`; resolves to whether it is pinned afterwards. */
  async toggle(req: PinRequest): Promise<boolean> {
    if (this.isPinned(req.url)) {
      await this.unpinUrl(req.url);
      return false;
    }
    return this.pin(req);
  }

  private async unpinUrl(url: string): Promise<void> {
    const drop = new Set(this.pinsOf(url).map((p) => p.id));
    if (drop.size) await this.save(this.prefs.settings().nav.pins.filter((p) => !drop.has(p.id)).slice(0, NOTIF_LIMITS.pinsMax));
  }

  private async save(pins: NavPin[]): Promise<void> {
    try {
      await this.prefs.save({ nav: { pins } });
    } catch (e) {
      this.toast.error(e);
    }
  }
}
