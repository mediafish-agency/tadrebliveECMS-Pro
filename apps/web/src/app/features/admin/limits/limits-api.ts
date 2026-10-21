import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { LEARNING_PLATFORM_PATHS, type TenantLimitsDto, type TenantLimitsWrite } from '@ecms/shared';

/** L-C1 — LEARNING_PLATFORM_PATHS.tenantLimits(id): a center's limits (GET tenant:read · PUT subscription:override). */
@Injectable({ providedIn: 'root' })
export class LimitsApi {
  private http = inject(HttpClient);

  get(tenantId: number): Observable<TenantLimitsDto> {
    return this.http.get<TenantLimitsDto>(LEARNING_PLATFORM_PATHS.tenantLimits(tenantId));
  }

  put(tenantId: number, body: TenantLimitsWrite): Observable<TenantLimitsDto> {
    return this.http.put<TenantLimitsDto>(LEARNING_PLATFORM_PATHS.tenantLimits(tenantId), body);
  }
}
