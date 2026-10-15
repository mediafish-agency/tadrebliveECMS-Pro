import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { PortalAdminSessionDto, PortalEraseRequest, PortalEraseResult, PortalLoginLinkResponse, PortalSettingsDto, PortalStudentAccessDto } from '@ecms/shared';
import { PortalAdminApi } from './portal-admin-api';
import { contactsFull, identitiesToEnd, phoneRows, sessionGroups } from './student-portal.model';

/** The one action running on the panel (a second tap while it runs is ignored). */
export type PanelBusy =
  | `contact:add` | `contact:${number}` | `block:${string}` | `unblock:${number}` | `link:${string}` | `end:${number}` | 'end:all' | `erase:${string}`;

/**
 * OWNER: W7 (Phase 4). The student page's «البوابة» panel state (provided by the panel): the phones that can sign in
 * (GET API.portalAdmin.student), the center's rules for the reasons (GET settings; optional), the live sessions, and the
 * actions — second guardians, «منع الوصول» / «إلغاء المنع», login links, signing phones out. After every change the
 * panel is read again (the live rule decides who sees the student: the server's answer is the truth). UI-free.
 */
@Injectable()
export class StudentPortalStore {
  private api = inject(PortalAdminApi);

  readonly studentId = signal<number | null>(null);
  readonly access = signal<PortalStudentAccessDto | null>(null);
  readonly settings = signal<PortalSettingsDto | null>(null);
  readonly sessions = signal<PortalAdminSessionDto[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly sessionsFailed = signal(false);
  readonly busy = signal<PanelBusy | null>(null);

  readonly rows = computed(() => {
    const a = this.access();
    return a ? phoneRows(a, this.settings()) : [];
  });
  readonly full = computed(() => {
    const a = this.access();
    return !!a && contactsFull(a);
  });
  readonly groups = computed(() => sessionGroups(this.sessions()));
  readonly endable = computed(() => identitiesToEnd(this.access(), this.sessions()));

  /** Load the panel of `studentId` (the access, the settings — for the reasons only — and the sessions). */
  async load(studentId: number): Promise<void> {
    this.studentId.set(studentId);
    this.loading.set(true);
    this.loadFailed.set(false);
    try {
      const [access, settings] = await Promise.all([
        firstValueFrom(this.api.student(studentId)),
        firstValueFrom(this.api.settings()).catch(() => null),
      ]);
      if (this.studentId() !== studentId) return; // another student meanwhile
      this.access.set(access);
      if (settings) this.settings.set(settings);
    } catch (e) {
      if (this.studentId() === studentId) this.loadFailed.set(true);
      throw e;
    } finally {
      if (this.studentId() === studentId) this.loading.set(false);
    }
    await this.loadSessions();
  }

  async loadSessions(): Promise<void> {
    const id = this.studentId();
    if (id === null) return;
    try {
      const list = await firstValueFrom(this.api.sessions(id));
      if (this.studentId() === id) {
        this.sessions.set(list ?? []);
        this.sessionsFailed.set(false);
      }
    } catch {
      if (this.studentId() === id) this.sessionsFailed.set(true);
    }
  }

  /** Re-read the access after a change (and the sessions after a sign-out); a failure keeps what is shown. */
  private async refresh(sessions = false): Promise<void> {
    const id = this.studentId();
    if (id === null) return;
    try {
      const access = await firstValueFrom(this.api.student(id));
      if (this.studentId() === id) this.access.set(access);
    } catch {
      /* the next load shows it */
    }
    if (sessions) await this.loadSessions();
  }

  /** Run one action at a time: undefined when another one runs. */
  async run<T>(key: PanelBusy, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.busy()) return undefined;
    this.busy.set(key);
    try {
      return await fn();
    } finally {
      this.busy.set(null);
    }
  }

  /** «إضافة رقم محمول إضافي» (`phone` E.164; 409 portal_contact_exists, 422 portal_contacts_full / invalid_phone). */
  addContact(phone: string, relation: string | null): Promise<boolean | undefined> {
    const id = this.studentId();
    if (id === null) return Promise.resolve(undefined);
    return this.run('contact:add', async () => {
      await firstValueFrom(this.api.addContact({ studentId: id, phone, relation: relation?.trim() || null }));
      await this.refresh();
      return true;
    });
  }

  removeContact(contactId: number): Promise<boolean | undefined> {
    return this.run(`contact:${contactId}`, async () => {
      await firstValueFrom(this.api.removeContact(contactId));
      await this.refresh(true);
      return true;
    });
  }

  /** «منع الوصول»: this phone may not see this student, whatever links them. */
  block(phone: string, reason: string | null): Promise<boolean | undefined> {
    const id = this.studentId();
    if (id === null) return Promise.resolve(undefined);
    return this.run(`block:${phone}`, async () => {
      await firstValueFrom(this.api.block({ studentId: id, phone, reason: reason?.trim() || null }));
      await this.refresh(true);
      return true;
    });
  }

  unblock(blockId: number): Promise<boolean | undefined> {
    return this.run(`unblock:${blockId}`, async () => {
      await firstValueFrom(this.api.unblock(blockId));
      await this.refresh();
      return true;
    });
  }

  /** «إرسال رابط الدخول»: a one-time login link for a phone that sees the student now (422 portal_phone_not_linked). */
  issueLink(phone: string): Promise<PortalLoginLinkResponse | undefined> {
    const id = this.studentId();
    if (id === null) return Promise.resolve(undefined);
    return this.run(`link:${phone}`, () => firstValueFrom(this.api.createLink({ studentId: id, phone })));
  }

  /**
   * «حذف بيانات البوابة لهذا الرقم» (portal:manage): the number's portal data at this center (PortalEraseResult: counts);
   * then the panel and its sessions are read again (the number's identity and devices are gone).
   */
  erase(body: PortalEraseRequest): Promise<PortalEraseResult | undefined> {
    return this.run(`erase:${body.phone}`, async () => {
      const res = await firstValueFrom(this.api.erase(body));
      await this.refresh(true);
      return res;
    });
  }

  /** Sign one phone (identity) out of every device. */
  endIdentity(identityId: number): Promise<boolean | undefined> {
    return this.run(`end:${identityId}`, async () => {
      await firstValueFrom(this.api.endIdentity(identityId));
      await this.refresh(true);
      return true;
    });
  }

  /** «تسجيل الخروج من جميع الأجهزة» for this student: every phone of the student with a live session. */
  endAll(): Promise<number | undefined> {
    const ids = this.endable();
    if (!ids.length) return Promise.resolve(0);
    return this.run('end:all', async () => {
      try {
        for (const id of ids) await firstValueFrom(this.api.endIdentity(id));
      } finally {
        await this.refresh(true);
      }
      return ids.length;
    });
  }
}
