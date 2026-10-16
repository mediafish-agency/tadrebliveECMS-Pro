import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  WA_PATHS,
  type WaAcceptNoticeRequest, type WaRegisterRequest, type WaSettingsDto, type WaSettingsWrite, type WaTemplatesResponse, type WaTestRequest, type WaTestResult,
  type WaWebhookSetupResult,
} from '@ecms/shared';

/**
 * OWNER: W1 (Phase 5). The «واتساب للأعمال» settings and templates routes (whatsapp:manage; M1's controllers). WA_PATHS is
 * kept out of routes.ts' API (the initial bundle): only this lazy chunk names them.
 */
@Injectable()
export class WaSettingsApi {
  private http = inject(HttpClient);

  settings(): Observable<WaSettingsDto> {
    return this.http.get<WaSettingsDto>(WA_PATHS.settings);
  }

  save(body: WaSettingsWrite): Observable<WaSettingsDto> {
    return this.http.put<WaSettingsDto>(WA_PATHS.settings, body);
  }

  /** «إلغاء الربط»: the credentials and the route removed (204). */
  disconnect(): Observable<unknown> {
    return this.http.delete(WA_PATHS.settings);
  }

  test(body: WaTestRequest): Observable<WaTestResult> {
    return this.http.post<WaTestResult>(WA_PATHS.test, body);
  }

  /** `replace`: only after the refusal wa_app_webhook_in_use was confirmed («استبدال العنوان») */
  setupWebhook(replace = false): Observable<WaWebhookSetupResult> {
    return this.http.post<WaWebhookSetupResult>(WA_PATHS.webhook, replace ? { replace: true } : {});
  }

  rotateHook(): Observable<WaSettingsDto> {
    return this.http.post<WaSettingsDto>(WA_PATHS.rotateHook, {});
  }

  register(pin: string): Observable<WaSettingsDto> {
    return this.http.post<WaSettingsDto>(WA_PATHS.register, { pin } satisfies WaRegisterRequest);
  }

  acceptNotice(version: number): Observable<WaSettingsDto> {
    return this.http.post<WaSettingsDto>(WA_PATHS.acceptNotice, { version } satisfies WaAcceptNoticeRequest);
  }

  templates(): Observable<WaTemplatesResponse> {
    return this.http.get<WaTemplatesResponse>(WA_PATHS.templates);
  }

  submitTemplates(): Observable<WaTemplatesResponse> {
    return this.http.post<WaTemplatesResponse>(WA_PATHS.templatesSubmit, {});
  }

  syncTemplates(): Observable<WaTemplatesResponse> {
    return this.http.post<WaTemplatesResponse>(WA_PATHS.templatesSync, {});
  }
}
