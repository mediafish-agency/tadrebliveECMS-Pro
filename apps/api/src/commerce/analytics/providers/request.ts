/** What a provider builds for one event: the relay posts it (relay.ts) and reads the answer the provider's way. */
import type { RelayProvider } from '@ecms/shared';

export interface ProviderRequest {
  provider: RelayProvider;
  /** never logged: GA4's carries the API secret */
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  /** `status`: a 2xx is a success (GA4 answers 204 to anything); `tiktok`: a 2xx AND `code: 0` in the JSON */
  check: 'status' | 'tiktok';
}

/** An absolute URL of the platform site: `origin` + the page's path (a path only: tracking never sends a query). */
export const pageUrl = (origin: string, page: string): string => `${origin.replace(/\/+$/, '')}${page.startsWith('/') ? page : `/${page}`}`;
