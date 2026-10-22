import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  API, WA_ERRORS, WA_TID, waSendMode,
  type ReminderDeliveryResponse, type ReminderLastWa, type ReminderSendRequest, type ReminderSendResponse, type WaSendKind, type WaSendMode,
  type WaStatusEvent,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { IS_DESKTOP_APP } from '../../core/context/desktop-shell';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NotificationsStore } from '../../core/notifications/notifications.store';
import {
  ALL_SEND_KINDS, adoptLastWa, applyDelivery, deliveryBatches, newClientKey, newestDelivery, parseDeliveries, sendFailure, sendOutcomeUnknown, serializeDeliveries,
  waMemoryKey, withStatus, type WaChipState, type WaDelivery, type WaSendItem,
} from './wa-send.model';

/**
 * What a «إرسال» did:
 * - `sent`: through the center's number (the chip follows its status);
 * - `link`: fell back to today's flow — WhatsApp was opened and `fallback` recorded it (POST API.reminders.log);
 * - `link_pending`: fell back, but the browser kept the new tab closed: the button is a plain wa.me link now (one more
 *   tap opens and records it, exactly as before Phase 5);
 * - `opted_out`: the number asked to stop messages — nothing sent, nothing opened;
 * - `declined`: «إرسال مرة أخرى» was declined after `wa_recently_sent`;
 * - `busy` / `blocked`: a send of this message is already running / it cannot be sent (no number, text too long).
 */
export type WaSendResult = 'sent' | 'link' | 'link_pending' | 'opted_out' | 'declined' | 'busy' | 'blocked';

/**
 * OWNER: W1 (Phase 5). One-click send through the center's own WhatsApp Business number (docs/PHASE5-PLAN.md §A
 * «One-click send»). A kind whose mode is `api` (WaBootFlags.kinds, waSendMode) is sent with POST API.reminders.send — a
 * fresh `clientKey` per click, never a text (the server renders it from the DB) — and its status chip follows the
 * `wa_status` stream (NotificationsStore.waStatus$) and GET API.reminders.delivery (refresh(): on each screen's load,
 * for the sends this tab remembers). Everything else is today's flow: the screens keep their plain wa.me link + POST
 * API.reminders.log, and a refusal falls back to it (sendFailure: the fallback matrix) — except `wa_opted_out` (a clear
 * message, nothing opened) and `wa_recently_sent` («إرسال مرة أخرى» with `force`).
 *
 * While the platform has not made WhatsApp Business available to the center (AppContext.whatsapp() null) every kind is
 * `link` and this service does nothing at all: no request, no storage, no chip.
 */
@Injectable({ providedIn: 'root' })
export class WaSendService {
  private http = inject(HttpClient);
  private app = inject(AppContext);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private auth = inject(AuthService);
  private doc = inject(DOCUMENT);
  private desktop = inject(IS_DESKTOP_APP);
  private transloco = inject(TranslocoService);
  private date = new AppDatePipe();

  /** the API sends of this tab, by the message's key (reminderKey) */
  private readonly sends = signal<ReadonlyMap<string, WaDelivery>>(new Map());
  /**
   * the API sends the screens' lists report (their rows' lastWa: another tab, another device, the automatic sends), by
   * key — never stored in the tab's memory (the lists bring them again) and never counted as sent here (the rows'
   * lastSentAt says that)
   */
  private readonly seen = signal<ReadonlyMap<string, WaDelivery>>(new Map());
  private readonly inFlight = signal<ReadonlySet<string>>(new Set());
  private readonly optedOut = signal<ReadonlySet<string>>(new Set());
  /** kinds / single messages that fell back to wa.me in this tab (the next tap is the plain link) */
  private readonly linkKinds = signal<ReadonlySet<WaSendKind>>(new Set());
  private readonly linkKeys = signal<ReadonlySet<string>>(new Set());
  /** whose memory was read from sessionStorage (a sign-in as someone else reads theirs) */
  private restoredFor: number | null = null;

  /** the platform made WhatsApp Business available to this center */
  readonly available = computed(() => this.app.whatsapp() !== null);
  /**
   * When each message of this tab's API sends went (by key): the screens count them as sent even before their lists
   * are read again (after a reload the server's «آخر إرسال» may not be there yet; empty while WhatsApp is not available).
   */
  readonly sentAt = computed<ReadonlyMap<string, string>>(() => new Map([...this.sends()].map(([k, d]) => [k, d.at])));

  constructor() {
    const sub = inject(NotificationsStore).waStatus$.subscribe((e) => this.onStatus(e));
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  /** `api` = the button sends through the center's number; `link` = today's wa.me link. */
  mode(item: { key: string; kind: WaSendKind }): WaSendMode {
    if (this.linkKeys().has(item.key) || this.linkKinds().has(item.kind)) return 'link';
    return waSendMode(this.app.whatsapp(), item.kind);
  }

  /**
   * The chip of a message sent (or refused) from this tab, or sent through the center's number elsewhere (the list's
   * lastWa: adopt()); null = none (today's «تم الإرسال» chip, if any).
   */
  chip(key: string): WaChipState | null {
    if (this.optedOut().has(key)) return 'opted_out';
    return this.delivery(key)?.status ?? null;
  }

  delivery(key: string): WaDelivery | null {
    return newestDelivery(this.sends().get(key), this.seen().get(key));
  }

  /**
   * The screens hand over their rows' lastWa when a list loads ([reminderKey, lastWa]; null = none any more): the chip
   * of a send from another tab or device, or of an automatic send, then follows the stream like this tab's own.
   */
  adopt(entries: Iterable<readonly [string, ReminderLastWa | null | undefined]>): void {
    if (!this.available()) return;
    this.restore();
    const next = adoptLastWa(this.seen(), entries);
    if (next !== this.seen()) this.seen.set(next);
  }

  busy(key: string): boolean {
    return this.inFlight().has(key);
  }

  isOptedOut(key: string): boolean {
    return this.optedOut().has(key);
  }

  /**
   * «إرسال» of a message whose mode is `api`. `fallback` is the screen's own link-mode handler (POST API.reminders.log
   * + its «تم الإرسال» mark): it runs when the send falls back and WhatsApp could be opened. `force` resends within the
   * «recently sent» window («إرسال مرة أخرى», «إعادة الإرسال»).
   */
  async send(item: WaSendItem, fallback: () => void, opts: { force?: boolean } = {}): Promise<WaSendResult> {
    // a failed message is sent again on purpose: never «recently sent»
    if (this.chip(item.key) === 'failed') opts = { ...opts, force: true };
    if (!item.link || !item.phone) return 'blocked';
    if (this.busy(item.key)) return 'busy';
    if (this.mode(item) !== 'api') return this.openFallback(item, fallback);
    this.restore();
    const body: ReminderSendRequest = { kind: item.kind, studentId: item.studentId, ref: item.ref, clientKey: newClientKey(), ...(opts.force ? { force: true } : {}) };
    this.setBusy(item.key, true);
    let res: ReminderSendResponse;
    try {
      res = await this.post(body);
    } catch (e) {
      if (!sendOutcomeUnknown(e)) {
        this.setBusy(item.key, false);
        return this.refused(item, fallback, e);
      }
      // the answer was lost (R5): the same clientKey again — the server answers the first send if it was queued
      try {
        res = await this.post(body);
      } catch (again) {
        this.setBusy(item.key, false);
        if (!sendOutcomeUnknown(again)) return this.refused(item, fallback, again);
        // still unknown: nothing opens (it may be on its way); a later tap meets the server's «recently sent» check
        this.toast.error(again);
        return 'blocked';
      }
    }
    this.setBusy(item.key, false);
    this.optedOut.update((s) => without(s, item.key));
    // a new message replaces the last one of this key (a resend starts again at its own status)
    this.put(item.key, { logId: res.logId, messageId: res.messageId, status: res.status, at: new Date().toISOString(), errorCode: null });
    return 'sent';
  }

  private post(body: ReminderSendRequest): Promise<ReminderSendResponse> {
    return firstValueFrom(this.http.post<ReminderSendResponse>(API.reminders.send, body));
  }

  /**
   * A message the API sent another way (the portal login link: PortalLoginLinkResponse.sent) — its chip follows the
   * stream like the reminders' (no log row: `logId` 0, never asked of the delivery list).
   */
  track(key: string, sent: { messageId: number; status: WaDelivery['status'] }): void {
    this.optedOut.update((s) => without(s, key));
    this.put(key, { logId: 0, messageId: sent.messageId, status: sent.status, at: new Date().toISOString(), errorCode: null });
  }

  /** «إعادة الإرسال» of a message that failed: a new message (`force`: it is not «recently sent»). */
  resend(item: WaSendItem, fallback: () => void): Promise<WaSendResult> {
    return this.send(item, fallback, { force: true });
  }

  /**
   * The statuses of this tab's API sends from GET API.reminders.delivery (≤ 100 log ids a call; read / failed ones are
   * final and not asked again). The screens call it when they load; nothing happens while WhatsApp is not available.
   */
  async refresh(): Promise<void> {
    if (!this.available()) return;
    void this.texts();
    this.restore();
    for (const ids of deliveryBatches(this.sends())) {
      try {
        const r = await firstValueFrom(this.http.get<ReminderDeliveryResponse>(API.reminders.delivery, { params: { logIds: ids.join(',') } }));
        this.sends.set(applyDelivery(this.sends(), r.items ?? []));
      } catch {
        return; // the chips keep what they show; the stream still moves them
      }
    }
    this.persist();
  }

  /**
   * The `whatsapp` scope's texts in the current language (the toasts, «إرسال مرة أخرى»). Loaded here — only once
   * WhatsApp is available — rather than by the screens' providers, so a center without it never fetches the file.
   */
  async texts(): Promise<void> {
    try {
      await firstValueFrom(this.transloco.load(`whatsapp/${this.i18n.lang()}`), { defaultValue: null });
    } catch {
      /* the shared WA_ERRORS texts and the core i18n still say it */
    }
  }

  /* ---------------------------------------------------------------- refusals */

  private async refused(item: WaSendItem, fallback: () => void, e: unknown): Promise<WaSendResult> {
    const f = sendFailure(e);
    if (f.kind === 'link') {
      if (f.scope === 'all') this.linkKinds.set(new Set(ALL_SEND_KINDS));
      else if (f.scope === 'kind') this.linkKinds.update((s) => new Set(s).add(item.kind));
      // opened first, while the click's user activation still holds; the explanation follows
      const r = this.openFallback(item, fallback);
      await this.texts();
      this.toast.info(this.i18n.t(r === 'link' ? 'whatsapp.send.fellBack' : 'whatsapp.send.clickAgain'));
      return r;
    }
    await this.texts();
    if (f.kind === 'opted_out') {
      this.optedOut.update((s) => new Set(s).add(item.key));
      this.toast.error({ message: this.text('whatsapp.send.optedOut', this.i18n.l(WA_ERRORS.wa_opted_out.message)) });
      return 'opted_out';
    }
    const message = f.sentAt ? this.i18n.t('whatsapp.send.recentAt', { time: this.date.transform(f.sentAt, 'time') }) : this.i18n.l(WA_ERRORS.wa_recently_sent.message);
    // the button stays busy while the question is open (a second tap would ask twice)
    this.setBusy(item.key, true);
    let again = false;
    try {
      again = await this.confirm.ask({
        title: this.i18n.t('whatsapp.send.recentTitle'), message, confirmText: this.i18n.t('whatsapp.send.again'), icon: 'message-circle',
        confirmTestId: WA_TID.sendAgain,
      });
    } finally {
      this.setBusy(item.key, false);
    }
    return again ? this.send(item, fallback, { force: true }) : 'declined';
  }

  /**
   * Today's flow after the API answered: open the wa.me link (still within the click's user activation; the desktop
   * app hands it to the system browser) and let the screen record it. A browser that keeps the tab closed leaves the
   * button as the plain link for one more tap — nothing is recorded that did not open.
   */
  private openFallback(item: WaSendItem, fallback: () => void): 'link' | 'link_pending' {
    this.linkKeys.update((s) => new Set(s).add(item.key));
    if (!this.openWindow(item.link!)) return 'link_pending';
    fallback();
    return 'link';
  }

  private openWindow(url: string): boolean {
    const win = this.doc.defaultView;
    if (!win?.open) return false;
    if (this.desktop) {
      // the desktop app routes a new window to the system browser and never hands one back
      win.open(url, '_blank', 'noopener,noreferrer');
      return true;
    }
    const w = win.open(url, '_blank');
    if (!w) return false;
    try {
      w.opener = null;
    } catch {
      /* a cross-origin window may refuse it: it is already detached */
    }
    return true;
  }

  /** A text of the `whatsapp` scope (the screens provide it), else the shared fallback. */
  private text(key: string, fallback: string): string {
    const t = this.i18n.t(key);
    return t && t !== key ? t : fallback;
  }

  /* ---------------------------------------------------------------- statuses */

  private onStatus(e: WaStatusEvent): void {
    const seen = moved(this.seen(), e);
    if (seen) this.seen.set(seen);
    const own = moved(this.sends(), e);
    if (!own) return;
    this.sends.set(own);
    this.persist();
  }

  private put(key: string, d: WaDelivery): void {
    this.sends.update((m) => new Map(m).set(key, d));
    this.persist();
  }

  private setBusy(key: string, on: boolean): void {
    this.inFlight.update((s) => (on ? new Set(s).add(key) : without(s, key)));
  }

  /* ---------------------------------------------------------------- the tab's memory */

  private storage(): Storage | null {
    try {
      return this.doc.defaultView?.sessionStorage ?? null;
    } catch {
      return null;
    }
  }

  /** Read this user's remembered sends once (after a reload the chips come back; refresh() brings their statuses). */
  private restore(): void {
    const user = this.auth.user()?.id ?? null;
    if (user === null || this.restoredFor === user) return;
    // another user signed in on this tab: their own memory only
    const switched = this.restoredFor !== null;
    this.restoredFor = user;
    let saved = new Map<string, WaDelivery>();
    try {
      saved = parseDeliveries(this.storage()?.getItem(waMemoryKey(user)) ?? null);
    } catch {
      /* storage refused: start empty */
    }
    // what this tab sent since keeps priority over what it remembered
    this.sends.set(new Map([...saved, ...(switched ? [] : this.sends())]));
    if (switched) {
      this.optedOut.set(new Set());
      this.linkKeys.set(new Set());
      this.seen.set(new Map());
    }
  }

  private persist(): void {
    const user = this.auth.user()?.id;
    if (user === undefined) return;
    try {
      this.storage()?.setItem(waMemoryKey(user), serializeDeliveries(this.sends()));
    } catch {
      /* private mode / quota: the chips still work for this page */
    }
  }
}

/** A status event applied to the deliveries it concerns (by message or log row); null = none moved. */
function moved(map: ReadonlyMap<string, WaDelivery>, e: WaStatusEvent): Map<string, WaDelivery> | null {
  if (!map.size) return null;
  let next: Map<string, WaDelivery> | null = null;
  for (const [key, d] of map) {
    if (d.messageId !== e.messageId && (e.logId === null || d.logId !== e.logId)) continue;
    const m = withStatus(d, e.status);
    if (m !== d) (next ??= new Map(map)).set(key, m);
  }
  return next;
}

function without<T>(s: ReadonlySet<T>, v: T): ReadonlySet<T> {
  if (!s.has(v)) return s;
  const next = new Set(s);
  next.delete(v);
  return next;
}
