import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { API, type CenterSettings, type TenantDomainInfo } from '@ecms/shared';

export interface CreateUserRequest {
  name: string;
  /** E.164 Egyptian mobile; also the login */
  phone: string;
  /** omitted → the server generates one */
  password?: string;
  roleIds: number[];
}

/** Server answer when a user is created / a password is reset. `password` is present when it was generated. */
export interface IssuedCredentials {
  id: number;
  login: string;
  password: string | null;
}

/** OWNER: F1. Center-side settings, custom domains and user administration endpoints. */
@Injectable({ providedIn: 'root' })
export class SettingsApi {
  private http = inject(HttpClient);

  center(): Observable<CenterSettings> {
    return this.http.get<CenterSettings>(API.settings.center);
  }
  saveCenter(patch: Partial<CenterSettings>): Observable<CenterSettings> {
    return this.http.patch<CenterSettings>(API.settings.center, patch);
  }
  /** PUT the prepared logo (logo-prepare.ts) as multipart `file`; answers the saved settings (new logoUrl). */
  uploadLogo(image: Blob, fileName: string): Observable<CenterSettings> {
    const form = new FormData();
    form.append('file', image, fileName);
    return this.http.put<CenterSettings>(API.settings.centerLogo, form);
  }
  removeLogo(): Observable<CenterSettings> {
    return this.http.delete<CenterSettings>(API.settings.centerLogo);
  }

  domains(): Observable<TenantDomainInfo[]> {
    return this.http.get<TenantDomainInfo[] | { domains: TenantDomainInfo[] }>(API.settings.domains).pipe(map(unwrapList('domains')));
  }
  addDomain(domain: string): Observable<TenantDomainInfo> {
    return this.http.post<TenantDomainInfo>(API.settings.domains, { domain });
  }
  verifyDomain(id: number): Observable<TenantDomainInfo> {
    return this.http.post<TenantDomainInfo>(API.settings.verifyDomain(id), {});
  }
  deleteDomain(id: number): Observable<void> {
    return this.http.delete<void>(`${API.settings.domains}/${id}`);
  }

  createUser(body: CreateUserRequest): Observable<IssuedCredentials> {
    return this.http.post<RawCredentials>('/api/users', body).pipe(map(toCredentials));
  }
  userRoleIds(userId: number): Observable<number[]> {
    return this.http.get<unknown>(API.users.roles(userId)).pipe(map(toIdList));
  }
  setUserRoles(userId: number, roleIds: number[]): Observable<unknown> {
    return this.http.put(API.users.roles(userId), { roleIds });
  }
  resetPassword(userId: number): Observable<IssuedCredentials> {
    return this.http.post<RawCredentials>(API.users.password(userId), {}).pipe(map((r) => toCredentials({ id: userId, ...r })));
  }
}

type RawCredentials = Partial<{ id: number; login: string; password: string | null; generatedPassword: string | null; user: { id: number; login: string } }>;

function toCredentials(r: RawCredentials): IssuedCredentials {
  return {
    id: r.id ?? r.user?.id ?? 0,
    login: r.login ?? r.user?.login ?? '',
    password: r.password ?? r.generatedPassword ?? null,
  };
}

/** Accepts `[1,2]`, `[{id:1}]`, `{roleIds:[…]}` or `{roles:[…]}`. */
function toIdList(r: unknown): number[] {
  const list = Array.isArray(r) ? r : ((r as { roleIds?: unknown[]; roles?: unknown[] } | null)?.roleIds ?? (r as { roles?: unknown[] } | null)?.roles ?? []);
  return list.map((x) => (typeof x === 'number' ? x : Number((x as { id?: number })?.id))).filter((n) => Number.isFinite(n));
}

function unwrapList<T>(key: string) {
  return (r: T[] | Record<string, T[]>): T[] => (Array.isArray(r) ? r : (r[key] ?? []));
}
