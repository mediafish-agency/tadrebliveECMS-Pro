import { Injectable, effect, inject, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import {
  API, type CreateTenantRequest, type CreateTenantResponse, type ProvisionStatus, type TenantActivityDto, type TenantDomainInfo, type TenantWipeDto,
  type TenantWipeKind, type TenantWipePreview, type TenantWipeRequest,
} from '@ecms/shared';

export const PLATFORM_SCOPE = provideTranslocoScope('platform');

/**
 * Loads the `platform` scope (and again on a language switch) for a page whose own template shows no scoped key —
 * e.g. an engine list — but whose code reads `platform.*` keys with I18nService.t() (a dialog title, a toast). The
 * scope provider alone loads it only when a template pipe asks. Call from a constructor (injection context).
 */
export function loadPlatformScope(): void {
  const transloco = inject(TranslocoService);
  const i18n = inject(I18nService);
  effect(() => {
    const lang = i18n.lang();
    untracked(() => transloco.load(`platform/${lang}`).subscribe({ error: () => undefined }));
  });
}

export type TenantAction = 'suspend' | 'activate' | 'retry' | 'migrate';

/** A tenant record from the generic engine (/api/m/tenant/:id on the platform host). */
export interface TenantRecord {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  primaryDomain: string | null;
  status: ProvisionStatus['status'];
  ownerName: string | null;
  ownerPhone: string | null;
  dbName: string | null;
  schemaVersion: number | null;
  migrationError: string | null;
  createdAt: string | null;
}

/** OWNER: F1. Platform console endpoints (centers provisioning, lifecycle, domains). */
@Injectable({ providedIn: 'root' })
export class PlatformApi {
  private http = inject(HttpClient);

  createTenant(body: CreateTenantRequest): Observable<CreateTenantResponse> {
    return this.http.post<CreateTenantResponse>(API.platform.tenants, body);
  }
  status(tenantId: number): Observable<ProvisionStatus> {
    return this.http.get<ProvisionStatus>(API.platform.tenantStatus(tenantId));
  }
  action(tenantId: number, action: TenantAction): Observable<Partial<ProvisionStatus> | null> {
    return this.http.post<Partial<ProvisionStatus> | null>(API.platform.tenantAction(tenantId, action), {});
  }
  domains(tenantId: number): Observable<TenantDomainInfo[]> {
    return this.http
      .get<TenantDomainInfo[] | { domains: TenantDomainInfo[] }>(API.platform.tenantDomains(tenantId))
      .pipe(map((r) => (Array.isArray(r) ? r : (r.domains ?? []))));
  }
  addDomain(tenantId: number, domain: string): Observable<TenantDomainInfo> {
    return this.http.post<TenantDomainInfo>(API.platform.tenantDomains(tenantId), { domain });
  }
  verifyDomain(domainId: number): Observable<TenantDomainInfo> {
    return this.http.post<TenantDomainInfo>(API.platform.verifyDomain(domainId), {});
  }
  deleteDomain(domainId: number): Observable<void> {
    return this.http.delete<void>(API.platform.domain(domainId));
  }
  /** the center's «النشاط» card (sales.ts; tenant:read) */
  activity(tenantId: number): Observable<TenantActivityDto> {
    return this.http.get<TenantActivityDto>(API.platform.tenantActivity(tenantId));
  }
  /** «منطقة الخطر» (center-wipe.ts; tenant:read): the counts, billing facts, the live job and the archive facts */
  wipePreview(tenantId: number): Observable<TenantWipePreview> {
    return this.http.get<TenantWipePreview>(API.platform.tenantWipePreview(tenantId));
  }
  /** the center's wipe jobs, newest first (tenant:read) */
  wipes(tenantId: number): Observable<TenantWipeDto[]> {
    return this.http.get<TenantWipeDto[]>(API.platform.tenantWipes(tenantId));
  }
  /** «إعادة تهيئة» / «حذف المركز» (tenant:wipe): 202 with the queued job */
  wipe(tenantId: number, kind: TenantWipeKind, body: TenantWipeRequest): Observable<TenantWipeDto> {
    return this.http.post<TenantWipeDto>(API.platform.tenantWipe(tenantId, kind), body);
  }
  /** «استكمال» of a job that failed after the drop (tenant:wipe) */
  resumeWipe(tenantId: number, wipeId: number): Observable<TenantWipeDto> {
    return this.http.post<TenantWipeDto>(API.platform.tenantWipeResume(tenantId, wipeId), {});
  }
}

/** Shared status-option colors (ok / warn / bad / info / muted) → tuiBadge tuiStatus appearances. */
export function statusAppearance(color: string | null | undefined): string {
  switch (color) {
    case 'ok': return 'positive';
    case 'warn': return 'warning';
    case 'bad': return 'negative';
    case 'info': return 'info';
    default: return 'neutral';
  }
}
