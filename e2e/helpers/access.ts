/**
 * «اشتراك المركز» e2e helpers (B2: read-only-browse.spec.ts, paywall.spec.ts): the console calls that move a center
 * into an access mode the way an admin would (billing on, then «فرض حالة» = API.platform.subscriptions force-state),
 * a sign-in that does not wait for the full shell, and a watcher of console errors, 402 answers and requests.
 */
import { expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type AuthResponse, type PlatformSettingDto, type SearchResponse, type SubscriptionState } from '@ecms/shared';
import { pathIs } from './ui.js';

/** The platform console's API with a platform admin's access token (from the console sign-in). */
export class PlatformApi {
  constructor(
    private readonly request: APIRequestContext,
    private readonly url: string,
    private readonly token: string,
  ) {}

  async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    const res = await this.request.fetch(this.url + path, {
      method, data: body, headers: { Authorization: `Bearer ${this.token}`, 'Accept-Language': 'ar' },
    });
    expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBe(true);
    return (await res.json()) as T;
  }

  async tenantId(slug: string): Promise<number> {
    const r = await this.call<SearchResponse>('POST', API.search('tenant'), { domain: ['slug', '=', slug], fields: ['id'], limit: 1 });
    expect(r.total, `tenant ${slug}`).toBe(1);
    return r.records[0]!.id as number;
  }

  /**
   * Billing on (a restriction needs it, §4.2 rule 6); a no-op when it already is. Returns what puts the setting back
   * as it was (billing off again when this turned it on), for the spec's afterEach: the other suites run with it off.
   */
  async enableBilling(): Promise<() => Promise<void>> {
    const cur = await this.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    if (cur.value.enabled) return async () => undefined;
    await this.call('PUT', API.platform.settings('billing'), { value: { ...cur.value, enabled: true }, version: cur.version });
    return async () => {
      const now = await this.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
      if (!now.value.enabled) return;
      await this.call('PUT', API.platform.settings('billing'), { value: { ...now.value, enabled: false }, version: now.version });
    };
  }

  /** «فرض حالة»: the subscription service writes tenants.access and the API forgets the cached center at once. */
  async forceState(tenantId: number, state: SubscriptionState): Promise<void> {
    await this.call('POST', API.platform.subscriptions.action(tenantId, 'force-state'), { state, reason: `e2e: ${state}` });
  }
}

/** Signs in on the login page and waits until the app left it (the full shell, the paywall or /kiosk). */
export async function signIn(page: Page, baseUrl: string, login: string, password: string): Promise<AuthResponse> {
  await page.goto(`${baseUrl}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(login);
  await page.getByTestId(TID.login.password).fill(password);
  const response = page.waitForResponse((r) => pathIs(r.url(), API.auth.login) && r.request().method() === 'POST');
  await page.getByTestId(TID.login.submit).click();
  const res = await response;
  expect(res.ok(), `login as ${login}: HTTP ${res.status()}`).toBe(true);
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  return (await res.json()) as AuthResponse;
}

export interface AccessWatch {
  /** console errors and page errors */
  errors: string[];
  /** `METHOD path` of every 402 answer */
  gated: string[];
  /** `METHOD path` of every /api request */
  api: string[];
  reset(): void;
}

/** Watches a browser context: console errors, uncaught page errors, /api requests and their 402 answers. */
export function watchAccess(ctx: BrowserContext): AccessWatch {
  const w: AccessWatch = {
    errors: [], gated: [], api: [],
    reset() {
      w.errors.length = 0;
      w.gated.length = 0;
      w.api.length = 0;
    },
  };
  const key = (method: string, url: string) => `${method} ${new URL(url).pathname}`;
  ctx.on('console', (m) => {
    if (m.type() === 'error') w.errors.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => w.errors.push(`${e.page()?.url()}: ${e.error().message}`));
  ctx.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) w.api.push(key(r.method(), r.url()));
  });
  ctx.on('response', (r) => {
    if (r.status() === 402) w.gated.push(key(r.request().method(), r.url()));
  });
  return w;
}
