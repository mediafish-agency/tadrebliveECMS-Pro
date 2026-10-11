import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ApiError, PortalSettingsDto, PortalSettingsWrite } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { PortalAdminApi } from './portal-admin-api';
import { canEnable, noticeState, settingsProblems, settingsWrite, type PortalSettingsForm } from './portal-settings.model';

/** What a save did: saved; nothing to send; refused here or by the API because the processor notice is missing; invalid. */
export type PortalSaveOutcome = 'saved' | 'unchanged' | 'notice_required' | 'invalid';

const codeOf = (e: unknown): string | undefined => (e as { error?: Partial<ApiError> } | null)?.error?.code;

/**
 * OWNER: W7 (Phase 4). The state of the «بوابة الطلاب وأولياء الأمور» settings section (provided by the section):
 * the saved settings, the processor notice's acceptance (the center owner only) and the GATE — the portal is never
 * switched on before the current notice is accepted (checked here before any request, and the API's 409 reloads the
 * settings). A change of `enabled` reloads the boot (AppContext.load) so the student page's «البوابة» tab follows.
 * UI-free: the section shows the toasts.
 */
@Injectable()
export class PortalSettingsStore {
  private api = inject(PortalAdminApi);
  private app = inject(AppContext);

  readonly settings = signal<PortalSettingsDto | null>(null);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly saving = signal(false);
  readonly accepting = signal(false);
  readonly endingAll = signal(false);

  readonly notice = computed(() => {
    const s = this.settings();
    return s ? noticeState(s) : 'none';
  });
  readonly canEnable = computed(() => {
    const s = this.settings();
    return !!s && canEnable(s);
  });

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadFailed.set(false);
    try {
      this.settings.set(await firstValueFrom(this.api.settings()));
    } catch (e) {
      this.loadFailed.set(true);
      throw e;
    } finally {
      this.loading.set(false);
    }
  }

  /** Accept the CURRENT processor notice (403 portal_owner_only for anyone but the center owner). */
  async acceptNotice(): Promise<PortalSettingsDto | null> {
    const s = this.settings();
    if (!s || this.accepting()) return null;
    this.accepting.set(true);
    try {
      const next = await firstValueFrom(this.api.acceptNotice(s.processorNotice.current));
      this.settings.set(next);
      return next;
    } finally {
      this.accepting.set(false);
    }
  }

  /**
   * Save what changed in `form`. `enabled: true` without the current notice accepted never leaves the browser
   * ('notice_required'); the API's own 409 (a notice published meanwhile) reloads the settings and says the same.
   */
  async save(form: PortalSettingsForm): Promise<PortalSaveOutcome> {
    const s = this.settings();
    if (!s || this.saving()) return 'unchanged';
    if (settingsProblems(form).length) return 'invalid';
    const body: PortalSettingsWrite = settingsWrite(form, s);
    if (!Object.keys(body).length) return 'unchanged';
    if (body.enabled === true && !canEnable(s)) return 'notice_required';
    this.saving.set(true);
    try {
      const next = await firstValueFrom(this.api.saveSettings(body));
      this.settings.set(next);
      if (next.enabled !== s.enabled) await this.app.load(); // the boot's portal flags: the student tab follows
      return 'saved';
    } catch (e) {
      if (codeOf(e) === 'portal_processor_notice_required') {
        await this.load().catch(() => undefined);
        return 'notice_required';
      }
      throw e;
    } finally {
      this.saving.set(false);
    }
  }

  /** «تسجيل الخروج من جميع الأجهزة»: every portal session of the center (portal:manage). */
  async endAll(): Promise<void> {
    if (this.endingAll()) return;
    this.endingAll.set(true);
    try {
      await firstValueFrom(this.api.endAll());
    } finally {
      this.endingAll.set(false);
    }
  }
}
