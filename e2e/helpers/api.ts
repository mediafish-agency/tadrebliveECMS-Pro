/**
 * API access for assertions and id lookups, and for setting up data a spec does not test through the UI
 * (`post`, e.g. attendance-guest.spec.ts creates its groups and students this way). The flow under test is always
 * driven through the UI. Uses the access token captured at login; on expiry it refreshes inside the page, where the
 * host-only refresh cookie lives, exactly like the app's own interceptor.
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  API,
  type AuthResponse,
  type Domain,
  type RecordData,
  type SearchRequest,
  type SearchResponse,
} from '@ecms/shared';

export class ApiSession {
  private constructor(
    private readonly page: Page,
    private readonly request: APIRequestContext,
    readonly baseUrl: string,
    private token: string,
  ) {}

  static fromLogin(page: Page, baseUrl: string, auth: AuthResponse): ApiSession {
    return new ApiSession(page, page.request, baseUrl, auth.accessToken);
  }

  async search<T extends Record<string, unknown> = RecordData>(model: string, body: SearchRequest = {}): Promise<SearchResponse<T>> {
    return this.post<SearchResponse<T>>(API.search(model), body);
  }

  async count(model: string, domain?: Domain, search?: string): Promise<number> {
    const res = await this.search(model, { ...(domain ? { domain } : {}), ...(search ? { search } : {}), limit: 1, fields: ['id'] });
    return res.total;
  }

  /** The single record matching `domain`; fails the test when there is none or more than one. */
  async one<T extends Record<string, unknown> = RecordData>(model: string, domain: Domain, fields?: string[]): Promise<T & { id: number }> {
    const res = await this.search<T>(model, { domain, limit: 2, fields });
    expect(res.total, `${model} matching ${JSON.stringify(domain)}`).toBe(1);
    return res.records[0]!;
  }

  async get<T extends Record<string, unknown> = RecordData>(model: string, id: number): Promise<T & { id: number }> {
    return this.send<T & { id: number }>('GET', API.record(model, id));
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return this.send<T>('POST', path, body);
  }

  /** PATCH a record through the generic engine (test setup), e.g. `patch(API.record('enrollment', 7), { state: 'withdrawn' })`. */
  patch<T>(path: string, body: unknown): Promise<T> {
    return this.send<T>('PATCH', path, body);
  }

  /** PUT a settings document, e.g. `put(API.portalAdmin.settings, { enabled: true })`. */
  put<T>(path: string, body: unknown): Promise<T> {
    return this.send<T>('PUT', path, body);
  }

  /** GET a JSON endpoint, e.g. `getJson(`${API.reminders.history}?studentId=7`)`. */
  getJson<T>(path: string): Promise<T> {
    return this.send<T>('GET', path);
  }

  /**
   * A POST whose refusal is the point (no assertion here): its status and JSON body, e.g. a second free copy's 409. `headers`
   * are added to the session's (an Idempotency-Key).
   */
  async attempt<T = unknown>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T }> {
    const call = () => this.request.fetch(this.baseUrl + path, { method: 'POST', data: body, headers: { ...this.headers(), ...headers } });
    let res = await call();
    if (res.status() === 401) {
      await this.refresh();
      res = await call();
    }
    return { status: res.status(), json: (await res.json().catch(() => null)) as T };
  }

  private async send<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, body?: unknown): Promise<T> {
    const call = () => this.request.fetch(this.baseUrl + path, { method, data: body, headers: this.headers() });
    let res = await call();
    if (res.status() === 401) {
      await this.refresh();
      res = await call();
    }
    expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBe(true);
    return (await res.json()) as T;
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}`, 'Accept-Language': 'ar' };
  }

  private async refresh(): Promise<void> {
    const auth = await this.page.evaluate(async (url) => {
      // the API's CSRF check wants X-ECMS; 204 = no refresh cookie in this page, 401 = the session ended
      const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-ECMS': '1' } });
      return r.status === 200 ? ((await r.json()) as { accessToken: string }) : null;
    }, API.auth.refresh);
    if (!auth) throw new Error('session refresh failed');
    this.token = auth.accessToken;
  }
}
