import type { ParamMap, Params } from '@angular/router';
import type { ModelDef } from '@ecms/shared';
import { sanitizeFacets, type Facet } from './facets';
import { parseUrlOrder, toUrlOrder, type SortSpec } from './order';

/**
 * List state in the URL: ?q=<base64url(UTF-8 JSON facets)>&o=-createdAt,nameAr&p=2&ps=80
 * Written with replaceUrl (no history spam); restored on load so links can be shared.
 */
export interface ListUrlState {
  facets: Facet[] | null;
  order: SortSpec[] | null;
  /** 1-based page */
  page: number;
  pageSize: number | null;
}

export const LIST_QUERY_KEYS = ['q', 'o', 'p', 'ps'] as const;

export function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(encoded: string): string | null {
  try {
    const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function encodeJson(value: unknown): string {
  return base64UrlEncode(JSON.stringify(value));
}

export function decodeJson(encoded: string | null | undefined): unknown {
  if (!encoded) return null;
  const text = base64UrlDecode(encoded);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const positiveInt = (raw: string | null, max: number): number | null => {
  const n = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : null;
};

export function readListUrl(params: ParamMap, meta: ModelDef): ListUrlState {
  const q = params.get('q');
  return {
    facets: q !== null ? sanitizeFacets(decodeJson(q), meta) : null,
    order: parseUrlOrder(params.get('o'), meta),
    page: positiveInt(params.get('p'), 100_000) ?? 1,
    pageSize: positiveInt(params.get('ps'), 200),
  };
}

/** Query params for the current state (defaults omitted → clean URLs). `q` is kept even when empty
 * so an explicitly cleared search is not replaced by the default favorite on reload. */
export function listUrlParams(s: { facets: readonly Facet[]; order: readonly SortSpec[]; defaultOrder: readonly SortSpec[]; page: number; pageSize: number; defaultPageSize: number }): Params {
  const order = toUrlOrder(s.order);
  return {
    q: encodeJson(s.facets),
    o: order && order !== toUrlOrder(s.defaultOrder) ? order : null,
    p: s.page > 1 ? s.page : null,
    ps: s.pageSize !== s.defaultPageSize ? s.pageSize : null,
  };
}
