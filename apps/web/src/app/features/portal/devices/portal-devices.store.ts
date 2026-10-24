import { Injectable, computed, inject, signal } from '@angular/core';
import type { PortalSessionDto } from '@ecms/shared';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { loadProblem, portalMessage, type LoadProblem, type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalSession } from '../portal-session';

/**
 * A device's icon from its label («Chrome على Android», «Safari على iPhone», "Edge on Windows"): the systems' names are
 * the same in both languages, so the label as stored and as shown (Q1: localizeDeviceLabel) give the same icon.
 */
export function deviceIcon(label: string | null): string {
  return label && /windows|mac|linux|chrome ?os/i.test(label) && !/android|iphone|ipad/i.test(label) ? '@tui.monitor' : '@tui.smartphone';
}

/**
 * OWNER: W6 (Phase 4). «الأجهزة» (the page draws it): the devices signed in with this number, one action at a time —
 * end one other device, end every other device (after the page's confirmation), sign this one out. A failed action
 * says why and changes nothing on screen.
 */
@Injectable()
export class PortalDevicesStore {
  private api = inject(PortalApi);
  private session = inject(PortalSession);

  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  readonly problem = signal<LoadProblem>('error');
  readonly sessions = signal<PortalSessionDto[]>([]);
  readonly others = computed(() => this.sessions().filter((s) => !s.current));
  /** the action in flight: a device id, 'others', or none */
  readonly busy = signal<number | 'others' | null>(null);
  readonly error = signal<PortalMessage | null>(null);
  /** the confirmation of the last action (an i18n key) */
  readonly done = signal<string | null>(null);

  async load(): Promise<void> {
    this.state.set(this.sessions().length ? 'ready' : 'loading');
    try {
      this.sessions.set(await this.api.sessions());
      this.state.set('ready');
    } catch (e) {
      this.problem.set(loadProblem(e));
      this.state.set('failed');
    }
  }

  /** «تسجيل الخروج» of one other device. */
  async endOne(id: number): Promise<boolean> {
    return this.act(id, async () => {
      await this.api.endSession(id);
      this.sessions.update((all) => all.filter((s) => s.id !== id));
      this.done.set('portal.devices.endedOne');
    });
  }

  /** «تسجيل الخروج من الأجهزة الأخرى»: every device but this one. */
  async endOthers(): Promise<boolean> {
    return this.act('others', async () => {
      await this.api.endOtherSessions();
      this.sessions.update((all) => all.filter((s) => s.current));
      this.done.set('portal.devices.endedOthers');
    });
  }

  /** «تسجيل الخروج من هذا الجهاز». */
  async logout(): Promise<void> {
    await this.session.logout();
  }

  private async act(what: number | 'others', run: () => Promise<void>): Promise<boolean> {
    if (this.busy() !== null) return false;
    this.busy.set(what);
    this.error.set(null);
    this.done.set(null);
    try {
      await run();
      return true;
    } catch (e) {
      this.error.set(portalMessage(e));
      return false;
    } finally {
      this.busy.set(null);
    }
  }
}
