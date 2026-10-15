import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, PORTAL_ERASE_PATH,
  type PortalAcceptNoticeRequest, type PortalAdminSessionDto, type PortalBlockCreate, type PortalBlockDto, type PortalContactCreate,
  type PortalContactDto, type PortalEraseRequest, type PortalEraseResult, type PortalLoginLinkCreate, type PortalLoginLinkResponse,
  type PortalSettingsDto, type PortalSettingsWrite, type PortalStudentAccessDto,
} from '@ecms/shared';

/**
 * OWNER: W7 (Phase 4). Typed client of API.portalAdmin.* — the staff side of the student and guardian portal (A7: settings,
 * the processor notice, the student panel, second guardians, blocks; A6: login links and sessions). Every route answers
 * 404 portal_disabled until the platform made the portal available to the center. Only lazy chunks import it.
 */
@Injectable({ providedIn: 'root' })
export class PortalAdminApi {
  private http = inject(HttpClient);

  /** portal:access (the panel reads it too) */
  settings(): Observable<PortalSettingsDto> {
    return this.http.get<PortalSettingsDto>(API.portalAdmin.settings);
  }
  /** portal:manage; `enabled: true` → 409 portal_processor_notice_required until the current notice is accepted */
  saveSettings(body: PortalSettingsWrite): Observable<PortalSettingsDto> {
    return this.http.put<PortalSettingsDto>(API.portalAdmin.settings, body);
  }
  /** portal:manage + the center owner (403 portal_owner_only) */
  acceptNotice(version: number): Observable<PortalSettingsDto> {
    return this.http.post<PortalSettingsDto>(API.portalAdmin.acceptNotice, { version } satisfies PortalAcceptNoticeRequest);
  }

  /** the student page's «البوابة» panel (portal:access) */
  student(id: number): Observable<PortalStudentAccessDto> {
    return this.http.get<PortalStudentAccessDto>(API.portalAdmin.student(id));
  }
  addContact(body: PortalContactCreate): Observable<PortalContactDto> {
    return this.http.post<PortalContactDto>(API.portalAdmin.contacts, body);
  }
  removeContact(id: number): Observable<void> {
    return this.http.delete<void>(API.portalAdmin.contact(id));
  }
  block(body: PortalBlockCreate): Observable<PortalBlockDto> {
    return this.http.post<PortalBlockDto>(API.portalAdmin.blocks, body);
  }
  unblock(id: number): Observable<void> {
    return this.http.delete<void>(API.portalAdmin.block(id));
  }
  /** «حذف بيانات البوابة لهذا الرقم» (portal:manage): counts only */
  erase(body: PortalEraseRequest): Observable<PortalEraseResult> {
    return this.http.post<PortalEraseResult>(PORTAL_ERASE_PATH, body);
  }

  /** a one-time login link (A6): the ABSOLUTE url, its expiry and the WhatsApp message */
  createLink(body: PortalLoginLinkCreate): Observable<PortalLoginLinkResponse> {
    return this.http.post<PortalLoginLinkResponse>(API.portalAdmin.links, body);
  }
  /** the live sessions of the phones linked to a student (portal:access) */
  sessions(studentId: number): Observable<PortalAdminSessionDto[]> {
    return this.http.get<PortalAdminSessionDto[]>(API.portalAdmin.sessions, { params: new HttpParams().set('studentId', studentId) });
  }
  /** every portal session of the center (portal:manage) */
  endAll(): Observable<void> {
    return this.http.delete<void>(API.portalAdmin.sessions);
  }
  /** one identity's sessions (portal:access) */
  endIdentity(identityId: number): Observable<void> {
    return this.http.delete<void>(API.portalAdmin.identitySessions(identityId));
  }
}
