import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ApiError, WaSettingsDto, WaTemplatesResponse, WaTestResult, WaWebhookSetupResult } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { WaSettingsApi } from './wa-settings-api';
import {
  canEnable, connState, enableNeeds, hasCredentials, noticeState, setupSteps, settingsProblems, settingsWrite, templateRows, templateSummary, testFailure,
  testRequest, type WaSettingsForm,
} from './wa-settings.model';

/** What a save did: saved; nothing to send; refused here (invalid fields, the activation lock) or the server's test failed. */
export type WaSaveOutcome = 'saved' | 'unchanged' | 'invalid' | 'notice_required' | 'not_configured' | 'unregistered' | 'test_failed';

/** The section's actions: one at a time (a second click while one runs does nothing). */
export type WaAction = 'save' | 'test' | 'register' | 'webhook' | 'rotate' | 'accept' | 'submit' | 'sync' | 'disconnect';

/** The last test: its answer and whether it tested what is typed (not saved yet) or the saved connection. */
export interface WaTestView {
  result: WaTestResult;
  typed: boolean;
}

const codeOf = (e: unknown): string | undefined => (e as { error?: Partial<ApiError> } | null)?.error?.code;

/** The boot's flags (AppContext.whatsapp: active, paused, chat, kinds) may follow a change of these. */
function bootMoved(a: WaSettingsDto | null, b: WaSettingsDto): boolean {
  return !a || a.active !== b.active || a.enabled !== b.enabled || a.chatEnabled !== b.chatEnabled || !!a.pausedReason !== !!b.pausedReason
    || a.notice.version !== b.notice.version || a.configured !== b.configured;
}

/**
 * OWNER: W1 (Phase 5). The state of the «واتساب للأعمال» section (provided by it; UI-free — the section shows the toasts
 * and the confirmations): the saved settings and templates, the last test, and every action of the section. The GATE:
 * «تفعيل» is never sent before the current notice is accepted and a token + a phone number id are saved (checked here
 * before any request; the API's 409 reloads). A change the boot's flags follow (enabled, the notice, the inbox, a pause,
 * the approved templates) reloads the boot (AppContext.load): the send buttons, the menu and the inbox follow at once.
 */
@Injectable()
export class WaSettingsStore {
  private api = inject(WaSettingsApi);
  private app = inject(AppContext);

  readonly settings = signal<WaSettingsDto | null>(null);
  readonly templates = signal<WaTemplatesResponse | null>(null);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly templatesFailed = signal(false);
  readonly busy = signal<WaAction | null>(null);
  readonly test = signal<WaTestView | null>(null);
  readonly webhookResult = signal<WaWebhookSetupResult | null>(null);

  readonly rows = computed(() => templateRows(this.templates()));
  readonly summary = computed(() => templateSummary(this.rows()));
  readonly notice = computed(() => {
    const s = this.settings();
    return s ? noticeState(s) : 'none';
  });
  readonly needs = computed(() => {
    const s = this.settings();
    return s ? enableNeeds(s) : { notice: false, token: false, phone: false, registered: false };
  });
  readonly canEnable = computed(() => {
    const s = this.settings();
    return !!s && canEnable(s);
  });
  readonly state = computed(() => {
    const s = this.settings();
    return s ? connState(s) : 'notConfigured';
  });
  readonly steps = computed(() => {
    const s = this.settings();
    return s ? setupSteps(s, this.rows()) : [];
  });
  /** «تسجيل الرقم» is offered: the saved number (or the last test's) is not registered on the Cloud API */
  readonly needsRegistration = computed(() => {
    const t = this.test()?.result;
    if (t?.ok && t.phone && !this.test()!.typed) return !t.phone.registered;
    return this.settings()?.configured === true && this.settings()?.registered === false;
  });

  isBusy(a: WaAction): boolean {
    return this.busy() === a;
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadFailed.set(false);
    try {
      const [s] = await Promise.all([firstValueFrom(this.api.settings()), this.loadTemplates()]);
      this.settings.set(s);
    } catch (e) {
      this.loadFailed.set(true);
      throw e;
    } finally {
      this.loading.set(false);
    }
  }

  /** The templates (a failure shows its own retry in the templates block; the section still loads). */
  async loadTemplates(): Promise<void> {
    this.templatesFailed.set(false);
    try {
      this.templates.set(await firstValueFrom(this.api.templates()));
    } catch {
      this.templatesFailed.set(true);
    }
  }

  /**
   * Save what changed. New credentials are tested by the server before anything is sealed: a refusal (422 with the
   * failed checks) is shown as the test's answer ('test_failed'). `enabled: true` never leaves the browser before the
   * activation lock opens ('notice_required' / 'not_configured'); the API's own 409 reloads and says the same.
   */
  async save(form: WaSettingsForm): Promise<WaSaveOutcome> {
    const s = this.settings();
    if (!s || this.busy()) return 'unchanged';
    if (settingsProblems(form).length) return 'invalid';
    const body = settingsWrite(form, s);
    if (!Object.keys(body).length) return 'unchanged';
    if (body.enabled === true) {
      const n = enableNeeds(s);
      if (!n.notice) return 'notice_required';
      if (!n.token || !n.phone) return 'not_configured';
      if (!n.registered) return 'unregistered';
    }
    return this.run('save', async () => {
      try {
        const next = await firstValueFrom(this.api.save(body));
        this.settings.set(next);
        if (hasCredentials(body)) this.test.set(null);
        if (bootMoved(s, next)) await this.app.load();
        return 'saved';
      } catch (e) {
        const code = codeOf(e);
        if (code === 'wa_notice_required' || code === 'wa_notice_outdated' || code === 'wa_not_configured' || code === 'wa_phone_unregistered') {
          await this.refresh();
          return code === 'wa_not_configured' ? 'not_configured' : code === 'wa_phone_unregistered' ? 'unregistered' : 'notice_required';
        }
        const failed = hasCredentials(body) ? testFailure(e) : null;
        if (failed) {
          this.test.set({ result: failed, typed: true });
          return 'test_failed';
        }
        throw e;
      }
    }, 'unchanged');
  }

  /** «اختبار الاتصال» with what is typed (the saved connection otherwise; that also refreshes the last test / a pause). */
  async runTest(form: WaSettingsForm): Promise<WaTestView | null> {
    const s = this.settings();
    if (!s) return null;
    const body = testRequest(form, s);
    const typed = Object.keys(body).length > 0;
    return this.run('test', async () => {
      let view: WaTestView;
      try {
        view = { result: await firstValueFrom(this.api.test(body)), typed };
      } catch (e) {
        const failed = testFailure(e);
        if (!failed) throw e;
        view = { result: failed, typed };
      }
      this.test.set(view);
      if (!typed) await this.refresh();
      return view;
    }, null);
  }

  /** «تسجيل الرقم» with the two-step PIN (used once, never kept). */
  async register(pin: string): Promise<WaSettingsDto | null> {
    return this.run('register', async () => {
      const next = await firstValueFrom(this.api.register(pin));
      this.settings.set(next);
      const t = this.test();
      if (t?.result.phone) this.test.set({ ...t, result: { ...t.result, phone: { ...t.result.phone, registered: true } } });
      return next;
    }, null);
  }

  /**
   * «ضبط الاستقبال تلقائيًا»: Meta's answer; the saved webhook state is read again either way. `replace` takes over an
   * app whose webhook goes to another system — only after the refusal wa_app_webhook_in_use and the confirm.
   */
  async setupWebhook(replace = false): Promise<WaWebhookSetupResult | null> {
    return this.run('webhook', async () => {
      const r = await firstValueFrom(this.api.setupWebhook(replace));
      this.webhookResult.set(r);
      await this.refresh();
      return r;
    }, null);
  }

  /** «تغيير الرابط»: a new hook key and verify token (the old URL stops at once). */
  async rotateHook(): Promise<WaSettingsDto | null> {
    return this.run('rotate', async () => {
      const next = await firstValueFrom(this.api.rotateHook());
      this.settings.set(next);
      this.webhookResult.set(null);
      return next;
    }, null);
  }

  /** Accept the CURRENT processor notice (the center owner; 403 wa_owner_only otherwise). */
  async acceptNotice(): Promise<WaSettingsDto | null> {
    const s = this.settings();
    if (!s) return null;
    return this.run('accept', async () => {
      let next: WaSettingsDto;
      try {
        next = await firstValueFrom(this.api.acceptNotice(s.notice.current));
      } catch (e) {
        // a new version was published meanwhile (409 wa_notice_outdated): show it, the toast says why
        if (codeOf(e) === 'wa_notice_outdated') await this.refresh();
        throw e;
      }
      this.settings.set(next);
      if (bootMoved(s, next)) await this.app.load();
      return next;
    }, null);
  }

  /** «إرسال القوالب للمراجعة» / «تحديث حالة القوالب»: the answer is the center's templates now. */
  submitTemplates(): Promise<WaTemplatesResponse | null> {
    return this.templateAction('submit', () => this.api.submitTemplates());
  }

  syncTemplates(): Promise<WaTemplatesResponse | null> {
    return this.templateAction('sync', () => this.api.syncTemplates());
  }

  /** «إلغاء الربط»: credentials and the route removed; the boot follows (every kind back to wa.me). */
  async disconnect(): Promise<boolean> {
    return this.run('disconnect', async () => {
      await firstValueFrom(this.api.disconnect());
      this.test.set(null);
      this.webhookResult.set(null);
      await this.refresh();
      await this.loadTemplates();
      await this.app.load();
      return true;
    }, false);
  }

  /* ---------------------------------------------------------------- helpers */

  private async templateAction(a: 'submit' | 'sync', call: () => ReturnType<WaSettingsApi['syncTemplates']>): Promise<WaTemplatesResponse | null> {
    return this.run(a, async () => {
      const before = this.summary().approved;
      const r = await firstValueFrom(call());
      this.templates.set(r);
      this.templatesFailed.set(false);
      if (templateSummary(templateRows(r)).approved !== before) await this.app.load();
      return r;
    }, null);
  }

  /** Read the saved settings again without failing the action that asked. */
  private async refresh(): Promise<void> {
    try {
      const prev = this.settings();
      const next = await firstValueFrom(this.api.settings());
      this.settings.set(next);
      if (bootMoved(prev, next)) await this.app.load();
    } catch {
      /* the next load shows it */
    }
  }

  private async run<T>(a: WaAction, fn: () => Promise<T>, idle: T): Promise<T> {
    if (this.busy()) return idle;
    this.busy.set(a);
    try {
      return await fn();
    } finally {
      this.busy.set(null);
    }
  }
}
