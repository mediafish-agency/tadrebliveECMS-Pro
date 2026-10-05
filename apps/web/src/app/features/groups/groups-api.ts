import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { API, type EnrollRequest, type EnrollResponse, type GenerateSessionsRequest, type M2O } from '@ecms/shared';

export interface GenerateSessionsResult {
  /** number of new sessions (the server may name it created / generated / inserted) */
  created: number | null;
}

/** Group actions: enroll students, generate sessions. */
@Injectable({ providedIn: 'root' })
export class GroupsApi {
  private http = inject(HttpClient);

  enroll(groupId: number, req: EnrollRequest): Observable<EnrollResponse> {
    return this.http.post<EnrollResponse>(API.groups.enroll(groupId), req).pipe(
      map((r) => ({ enrolled: r?.enrolled ?? [], waitlisted: r?.waitlisted ?? [], errors: r?.errors ?? [], warnings: r?.warnings ?? [] })),
    );
  }

  generateSessions(groupId: number, req: GenerateSessionsRequest = {}): Observable<GenerateSessionsResult> {
    return this.http.post<Record<string, unknown> | null>(API.groups.generateSessions(groupId), req).pipe(
      map((r) => {
        const n = r?.['created'] ?? r?.['generated'] ?? r?.['inserted'] ?? r?.['count'];
        return { created: typeof n === 'number' ? n : null };
      }),
    );
  }
}

/** Read a many2one value from a record (`{id, display}` or a bare id). */
export function m2o(v: unknown): M2O | null {
  if (v && typeof v === 'object' && 'id' in v) return v as M2O;
  return typeof v === 'number' ? { id: v, display: `#${v}` } : null;
}

/** «18/25 · المتبقي 7» style capacity info for a group record. */
export function seatsInfo(r: Record<string, unknown>): { enrolled: number; capacity: number; free: number; full: boolean } {
  const capacity = Number(r['capacity'] ?? 0);
  const enrolled = Number(r['enrolledCount'] ?? 0);
  const free = r['seatsLeft'] != null ? Number(r['seatsLeft']) : capacity - enrolled;
  return { enrolled, capacity, free, full: capacity > 0 && free <= 0 };
}
