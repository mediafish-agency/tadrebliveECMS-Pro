import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, firstValueFrom } from 'rxjs';
import type {
  ChatConversationDto, ChatEventKind, ChatFilter, ChatMessageDto, ChatPatchRequest, ChatStreamEvent, ChatTemplateOption, ChatUserRef, WaStatusEvent,
  WaTemplateKind,
} from '@ecms/shared';
import { isAccess402 } from '../../core/api/access-402';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { NotificationsStore, type NotifConnection } from '../../core/notifications/notifications.store';
import { ChatApi } from './chat-api';
import {
  appendPage, applyStatus, attachKind, chatAbilities, mergeMessages, newClientKey, removeConversation, replyWindow, searchParam, threadItems,
  upsertConversation, type AttachKind,
} from './chat.model';

/** A send shown before (or instead of) the API's answer: the optimistic bubble, «إعادة الإرسال» when it failed. */
export interface LocalSend {
  /** the clientKey: a retry of this send sends it once */
  key: string;
  /** the conversation */
  cid: number;
  kind: 'text' | 'template' | 'file';
  /** the text / the caption / the template's preview */
  text: string | null;
  template: WaTemplateKind | null;
  studentId: number | null;
  replyTo: number | null;
  file: File | null;
  fileKind: AttachKind | null;
  /** an image's own preview (an object URL of the picked file; revoked when the bubble goes) */
  previewUrl: string | null;
  state: 'sending' | 'failed';
  /** why it failed (the API's message), and its code */
  error: string | null;
  code: string | null;
  at: string;
}

export type LoadState = 'loading' | 'ready' | 'failed';
export type ThreadState = 'idle' | 'loading' | 'ready' | 'failed' | 'missing';

/** The code of an API error ({code}), else null. */
export function errorCode(e: unknown): string | null {
  const body = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null) : null;
  return typeof body?.code === 'string' ? body.code : null;
}

/**
 * OWNER: W2 (Phase 5). The inbox's state for one visit of /chat (provided by its route): the conversation list (filter,
 * search, cursor pages), the open conversation and its thread (older pages, the optimistic sends), the templates, the
 * media blobs, and the live side — the stream's thin `chat {c, k}` hints refetch the conversation (and, when it is open,
 * the newest thread page: the delta), `wa_status` moves a tick, and a reconnect (or polling) catches up. The open
 * conversation is marked read while its thread is on screen and the tab visible (chat:reply holders only; the badge
 * follows through the notifications store's own badge hint). No Angular effect lives here: the page wires the clock,
 * the visibility and the connection in (specs drive the same methods).
 */
@Injectable()
export class ChatStore {
  private readonly api = inject(ChatApi);
  private readonly auth = inject(AuthService);
  private readonly ctx = inject(AppContext);
  private readonly notif = inject(NotificationsStore);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly doc = inject(DOCUMENT);

  /** timers (specs set them to 0) */
  readonly timing = { eventMs: 250, searchMs: 300, pollMs: 45_000 };

  readonly can = computed(() => chatAbilities(this.auth.user()));
  readonly meId = computed(() => this.auth.user()?.id ?? null);
  readonly me = computed<ChatUserRef | null>(() => {
    const u = this.auth.user();
    return u ? { id: u.id, name: u.name } : null;
  });
  /** Meta refused the connection: reading and assigning go on, sending answers wa_paused */
  readonly paused = computed(() => this.ctx.whatsapp()?.paused === true);
  readonly centerName = computed(() => this.ctx.tenant()?.nameAr ?? '');
  /** a minute clock: the reply window closes by itself */
  readonly now = signal(Date.now());
  readonly visible = signal(true);

  /* ---------------------------------------------------------------- the list */
  readonly filter = signal<ChatFilter>('all');
  /** the search box as typed */
  readonly query = signal('');
  readonly list = signal<ChatConversationDto[]>([]);
  readonly next = signal<string | null>(null);
  readonly listState = signal<LoadState>('loading');
  readonly listMore = signal<'idle' | 'loading' | 'failed'>('idle');
  /** the search the list shows (null = none) */
  readonly searching = signal<string | null>(null);
  private listGen = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  /* ---------------------------------------------------------------- the open conversation */
  readonly selectedId = signal<number | null>(null);
  readonly conversation = signal<ChatConversationDto | null>(null);
  readonly messages = signal<ChatMessageDto[]>([]);
  readonly before = signal<number | null>(null);
  readonly threadState = signal<ThreadState>('idle');
  readonly olderState = signal<'idle' | 'loading' | 'failed'>('idle');
  readonly pending = signal<LocalSend[]>([]);
  /** the thread pane is on screen (on a phone: /chat/:id) — set by the thread component */
  readonly threadShown = signal(false);
  private threadGen = 0;

  readonly window = computed(() => replyWindow(this.conversation(), this.now()));
  readonly items = computed(() => threadItems(this.messages()));
  readonly openPending = computed(() => this.pending().filter((p) => p.cid === this.selectedId()));

  /** the action running now (its name): one at a time, the buttons show it */
  readonly busy = signal<string | null>(null);

  /* ---------------------------------------------------------------- templates and assignees */
  readonly templates = signal<ChatTemplateOption[] | null>(null);
  readonly templatesState = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  private readonly apiAssignees = signal<ChatUserRef[] | null>(null);
  /** «إسناد إلى»: the API's list once it has one; until then the user and the assignees seen in the list */
  readonly assigneeOptions = computed<ChatUserRef[]>(() => {
    const out = new Map<number, ChatUserRef>();
    const me = this.me();
    if (me && this.can().reply) out.set(me.id, me);
    const fromApi = this.apiAssignees();
    if (fromApi) for (const u of fromApi) out.set(u.id, u);
    else {
      for (const c of this.list()) if (c.assignedTo) out.set(c.assignedTo.id, c.assignedTo);
      const a = this.conversation()?.assignedTo;
      if (a) out.set(a.id, a);
    }
    return [...out.values()].sort((a, b) => (a.id === me?.id ? -1 : b.id === me?.id ? 1 : a.name.localeCompare(b.name, 'ar')));
  });

  /** inbound messages that just arrived in the open thread (the pill and the aria-live line) */
  readonly arrivals = new Subject<ChatMessageDto[]>();
  /** the open conversation was deleted (here or elsewhere): the page goes back to the list */
  readonly gone = new Subject<number>();

  private readonly queued = new Map<number, Set<ChatEventKind>>();
  private eventTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly reading = new Set<number>();
  /** a read that failed is not tried again until something changes (no request loop) */
  private readonly readRefused = new Set<number>();
  private readonly blobs = new Map<number, Promise<string>>();
  private readonly blobUrls = new Set<string>();
  private wasLive = false;
  private lostLive = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.notif.chat$.pipe(takeUntilDestroyed(destroyRef)).subscribe((e) => this.onChat(e));
    this.notif.waStatus$.pipe(takeUntilDestroyed(destroyRef)).subscribe((e) => this.onStatus(e));
    destroyRef.onDestroy(() => this.dispose());
    this.visible.set(this.doc.visibilityState !== 'hidden');
  }

  /* ================================================================ the list */

  async loadList(): Promise<void> {
    const gen = ++this.listGen;
    const q = searchParam(this.query());
    this.listState.set('loading');
    this.listMore.set('idle');
    try {
      const page = await firstValueFrom(this.api.list({ filter: this.filter(), q }));
      if (gen !== this.listGen) return;
      this.searching.set(q);
      this.list.set(page.items);
      this.next.set(page.next);
      this.listState.set('ready');
    } catch {
      if (gen === this.listGen) this.listState.set('failed');
    }
  }

  async loadMore(): Promise<void> {
    const cursor = this.next();
    if (!cursor || this.listMore() === 'loading' || this.listState() !== 'ready') return;
    const gen = this.listGen;
    this.listMore.set('loading');
    try {
      const page = await firstValueFrom(this.api.list({ filter: this.filter(), q: this.searching(), cursor }));
      if (gen !== this.listGen) return;
      this.list.update((l) => appendPage(l, page.items));
      this.next.set(page.next);
      this.listMore.set('idle');
    } catch {
      if (gen === this.listGen) this.listMore.set('failed');
    }
  }

  setFilter(f: ChatFilter): void {
    if (f === this.filter() && this.listState() !== 'failed') return;
    this.filter.set(f);
    void this.loadList();
  }

  /** The search box: the list follows after a short pause (and at once when cleared). */
  setQuery(q: string): void {
    this.query.set(q);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    const want = searchParam(q);
    if (want === this.searching()) return;
    const run = () => {
      this.searchTimer = null;
      if (searchParam(this.query()) !== this.searching()) void this.loadList();
    };
    if (want === null || this.timing.searchMs <= 0) run();
    else this.searchTimer = setTimeout(run, this.timing.searchMs);
  }

  private upsert(c: ChatConversationDto): void {
    this.list.update((l) => upsertConversation(l, c, { filter: this.filter(), meId: this.meId(), searching: this.searching() !== null, keepId: this.selectedId() }));
  }

  /** An answer about a conversation (an action, a delta): the list row and, when it is open, the thread's head. */
  private applyConversation(c: ChatConversationDto): void {
    this.upsert(c);
    if (c.id === this.selectedId()) this.conversation.set(c);
  }

  /* ================================================================ the open conversation */

  async open(id: number): Promise<void> {
    if (id === this.selectedId() && this.threadState() !== 'failed' && this.threadState() !== 'missing') return;
    const gen = ++this.threadGen;
    this.selectedId.set(id);
    this.conversation.set(this.list().find((c) => c.id === id) ?? null);
    this.messages.set([]);
    this.before.set(null);
    this.olderState.set('idle');
    this.threadState.set('loading');
    this.readRefused.delete(id);
    try {
      const page = await firstValueFrom(this.api.messages(id));
      if (gen !== this.threadGen) return;
      this.messages.set(mergeMessages([], page.items));
      this.before.set(page.before);
      this.threadState.set('ready');
      this.applyConversation(page.conversation);
      this.maybeMarkRead();
    } catch (e) {
      if (gen !== this.threadGen) return;
      this.threadState.set(e instanceof HttpErrorResponse && e.status === 404 ? 'missing' : 'failed');
    }
  }

  /** Back to the list (a phone's back, or the conversation went away). */
  closeThread(): void {
    this.threadGen++;
    this.selectedId.set(null);
    this.conversation.set(null);
    this.messages.set([]);
    this.before.set(null);
    this.threadState.set('idle');
  }

  async loadOlder(): Promise<void> {
    const id = this.selectedId();
    const before = this.before();
    if (id === null || before === null || this.olderState() === 'loading' || this.threadState() !== 'ready') return;
    const gen = this.threadGen;
    this.olderState.set('loading');
    try {
      const page = await firstValueFrom(this.api.messages(id, before));
      if (gen !== this.threadGen) return;
      this.messages.update((ms) => mergeMessages(ms, page.items));
      this.before.set(page.before);
      this.olderState.set('idle');
    } catch {
      if (gen === this.threadGen) this.olderState.set('failed');
    }
  }

  /**
   * The newest thread page merged in (the stream's delta): new messages appended, statuses moved up. A gap (more new
   * messages than a page) replaces the thread with that page.
   */
  async refreshThread(): Promise<void> {
    const id = this.selectedId();
    if (id === null || this.threadState() !== 'ready') return;
    const gen = this.threadGen;
    try {
      const page = await firstValueFrom(this.api.messages(id));
      if (gen !== this.threadGen) return;
      const shown = this.messages();
      const lastId = shown.length ? shown[shown.length - 1]!.id : 0;
      const gap = shown.length > 0 && page.before !== null && page.items.length > 0 && page.items[0]!.id > lastId;
      this.messages.set(gap ? mergeMessages([], page.items) : mergeMessages(shown, page.items));
      if (gap) this.before.set(page.before);
      this.applyConversation(page.conversation);
      const fresh = page.items.filter((m) => m.id > lastId && m.direction === 'in');
      if (fresh.length && lastId > 0) this.arrivals.next(fresh);
      this.maybeMarkRead();
    } catch (e) {
      if (gen === this.threadGen && e instanceof HttpErrorResponse && e.status === 404) this.forget(id);
    }
  }

  /* ================================================================ read */

  setVisible(v: boolean): void {
    this.visible.set(v);
    if (v) this.maybeMarkRead();
  }

  setThreadShown(v: boolean): void {
    this.threadShown.set(v);
    if (v) this.maybeMarkRead();
  }

  /** POST read once the open conversation has unread messages, its thread is on screen and the tab visible. */
  maybeMarkRead(): void {
    const c = this.conversation();
    if (!c || c.unread <= 0 || !this.can().reply || !this.visible() || !this.threadShown() || this.threadState() !== 'ready') return;
    if (this.reading.has(c.id) || this.readRefused.has(c.id)) return;
    this.reading.add(c.id);
    firstValueFrom(this.api.read(c.id))
      .then((dto) => {
        this.applyConversation(dto);
        this.refreshBadges();
      })
      .catch(() => this.readRefused.add(c.id))
      .finally(() => this.reading.delete(c.id));
  }

  /* ================================================================ the live side */

  private onChat(e: ChatStreamEvent): void {
    if (e.k === 'deleted') {
      this.forget(e.c);
      return;
    }
    const kinds = this.queued.get(e.c) ?? new Set<ChatEventKind>();
    kinds.add(e.k);
    this.queued.set(e.c, kinds);
    if (e.k === 'message') this.readRefused.delete(e.c);
    if (this.eventTimer) return;
    this.eventTimer = setTimeout(() => void this.flushEvents(), this.timing.eventMs);
  }

  /**
   * The queued hints: each conversation fetched once (its row, the thread's head), the list's first page once (the order
   * and what the filter / search shows now), and the open thread's newest page when it got a message / status.
   */
  async flushEvents(): Promise<void> {
    if (this.eventTimer) clearTimeout(this.eventTimer);
    this.eventTimer = null;
    const batch = [...this.queued.entries()];
    this.queued.clear();
    if (!batch.length) return;
    const head = this.listState() === 'ready' ? this.mergeFirstPage() : Promise.resolve();
    await Promise.all([head, ...batch.map(async ([id, kinds]) => {
      try {
        const c = await firstValueFrom(this.api.conversation(id));
        if (this.destroyed) return;
        this.applyConversation(c);
        if (id === this.selectedId() && (kinds.has('message') || kinds.has('status'))) await this.refreshThread();
        else if (id === this.selectedId()) this.maybeMarkRead();
      } catch (err) {
        if (err instanceof HttpErrorResponse && err.status === 404) this.forget(id);
      }
    })]);
  }

  /** The list's first page now (filter + search): every row of it belongs, so each is placed (pages below stay). */
  private async mergeFirstPage(): Promise<void> {
    const gen = this.listGen;
    try {
      const page = await firstValueFrom(this.api.list({ filter: this.filter(), q: this.searching() }));
      if (gen !== this.listGen || this.destroyed) return;
      const rules = { filter: this.filter(), meId: this.meId(), searching: false, keepId: this.selectedId() };
      this.list.update((l) => page.items.reduce((acc, c) => upsertConversation(acc, c, rules), l));
      if (!this.list().length) this.next.set(page.next);
    } catch {
      // the next hint (or the catch-up) tries again
    }
  }

  private onStatus(e: WaStatusEvent): void {
    const next = applyStatus(this.messages(), e.messageId, e.status);
    if (next) this.messages.set(next);
  }

  /** A conversation that no longer exists: out of the list; when open, the page goes back to the list. */
  private forget(id: number): void {
    this.list.update((l) => removeConversation(l, id));
    this.pending.update((p) => p.filter((x) => x.cid !== id || (this.revokePreview(x), false)));
    if (id === this.selectedId()) {
      this.closeThread();
      this.gone.next(id);
    }
  }

  /**
   * The notifications stream's state (the page passes it in): after a drop the list's first page and the open thread
   * are read again (`chat` hints are not replayed); while it polls, the same every timing.pollMs.
   */
  onConnection(c: NotifConnection): void {
    if (c === 'live') {
      if (this.wasLive && this.lostLive) void this.catchUp();
      this.wasLive = true;
      this.lostLive = false;
      this.stopPolling();
    } else {
      if (this.wasLive) this.lostLive = true;
      if (c === 'polling' || c === 'retrying') this.startPolling();
    }
  }

  /** The list's first page merged in (pages already shown stay), and the open thread's newest page. */
  async catchUp(): Promise<void> {
    if (this.listState() === 'ready') await this.mergeFirstPage();
    await this.refreshThread();
  }

  private startPolling(): void {
    if (this.pollTimer || this.timing.pollMs <= 0) return;
    this.pollTimer = setInterval(() => void this.catchUp(), this.timing.pollMs);
  }

  private stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  /* ================================================================ sending */

  /** Free text inside the window (an optimistic bubble at once). */
  sendText(text: string, replyTo: number | null = null): Promise<void> {
    return this.queueSend({ kind: 'text', text: text.trim(), replyTo });
  }

  /** An approved template about one of the conversation's students (the window is closed). */
  sendTemplate(kind: WaTemplateKind, studentId: number, preview: string): Promise<void> {
    return this.queueSend({ kind: 'template', template: kind, studentId, text: preview });
  }

  /** A file (an image already compressed), with its caption. */
  sendFile(file: File, caption: string | null): Promise<void> {
    const fileKind = attachKind(file);
    const previewUrl = fileKind === 'image' ? this.objectUrl(file) : null;
    return this.queueSend({ kind: 'file', file, fileKind, previewUrl, text: caption?.trim() || null });
  }

  private queueSend(p: Partial<LocalSend> & Pick<LocalSend, 'kind'>): Promise<void> {
    const cid = this.selectedId();
    if (cid === null) return Promise.resolve();
    const l: LocalSend = {
      key: newClientKey(), cid, text: null, template: null, studentId: null, replyTo: null, file: null, fileKind: null, previewUrl: null,
      state: 'sending', error: null, code: null, at: new Date().toISOString(), ...p,
    };
    this.pending.update((list) => [...list, l]);
    return this.deliver(l);
  }

  /** «إعادة الإرسال» of a bubble that failed here: the same clientKey (the API answers the first send if it got it). */
  retry(key: string): Promise<void> {
    const l = this.pending().find((x) => x.key === key);
    if (!l || l.state === 'sending') return Promise.resolve();
    return this.deliver(l);
  }

  discard(key: string): void {
    this.pending.update((p) => p.filter((x) => x.key !== key || (this.revokePreview(x), false)));
  }

  /** «إعادة الإرسال» of a message Meta refused (a new send of the same text / template). */
  resend(m: ChatMessageDto): Promise<void> {
    if (m.kind === 'template' && m.template?.kind && m.studentId !== null) return this.sendTemplate(m.template.kind, m.studentId, m.body ?? '');
    return m.body ? this.sendText(m.body) : Promise.resolve();
  }

  private async deliver(l: LocalSend): Promise<void> {
    this.pending.update((p) => p.map((x) => (x.key === l.key ? { ...x, state: 'sending', error: null, code: null } : x)));
    try {
      const m = await firstValueFrom(
        l.kind === 'file' && l.file
          ? this.api.upload(l.cid, l.file, l.file.name, l.fileKind === 'audio' ? null : l.text, l.key)
          : this.api.send(l.cid, l.kind === 'template'
            ? { template: l.template!, studentId: l.studentId ?? undefined, clientKey: l.key }
            : { text: l.text ?? '', clientKey: l.key, ...(l.replyTo ? { replyTo: l.replyTo } : {}) }),
      );
      this.discard(l.key);
      if (l.cid === this.selectedId()) this.messages.update((ms) => mergeMessages(ms, [m]));
    } catch (e) {
      const code = errorCode(e);
      this.pending.update((p) => p.map((x) => (x.key === l.key ? { ...x, state: 'failed', error: this.toast.message(e), code } : x)));
      // the window closed meanwhile / the connection changed: the composer follows the conversation now
      if (code === 'wa_window_closed' || code === 'wa_opted_out') void this.reloadConversation(l.cid);
    }
  }

  private async reloadConversation(id: number): Promise<void> {
    try {
      this.applyConversation(await firstValueFrom(this.api.conversation(id)));
    } catch {
      // the stream brings it later
    }
  }

  /* ================================================================ actions */

  private async act(name: string, run: () => Promise<void>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(name);
    try {
      await run();
      return true;
    } catch (e) {
      this.report(e);
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  private patch(name: string, body: ChatPatchRequest, done: string): Promise<boolean> {
    const id = this.selectedId();
    if (id === null) return Promise.resolve(false);
    return this.act(name, async () => {
      this.applyConversation(await firstValueFrom(this.api.patch(id, body)));
      this.toast.success(this.i18n.t(done));
    });
  }

  /** «إسناد إلى» (null = «إلغاء الإسناد») */
  assign(userId: number | null): Promise<boolean> {
    return this.patch('assign', { assignTo: userId }, userId === null ? 'chat.toast.unassigned' : 'chat.toast.assigned');
  }
  setClosed(closed: boolean): Promise<boolean> {
    return this.patch(closed ? 'close' : 'reopen', { status: closed ? 'closed' : 'open' }, closed ? 'chat.toast.closed' : 'chat.toast.reopened');
  }
  /** «إيقاف الرسائل لهذا الرقم» / «السماح بالرسائل مرة أخرى» */
  setOptedOut(optedOut: boolean): Promise<boolean> {
    return this.patch('optOut', { optedOut }, optedOut ? 'chat.toast.optedOut' : 'chat.toast.optedIn');
  }

  /** «حذف المحادثة» (whatsapp:manage; the page asks first) */
  remove(): Promise<boolean> {
    const id = this.selectedId();
    if (id === null) return Promise.resolve(false);
    return this.act('delete', async () => {
      await firstValueFrom(this.api.remove(id));
      this.toast.success(this.i18n.t('chat.toast.deleted'));
      this.forget(id);
    });
  }

  /** «محادثة جديدة»: the `contact` template to one of the student's numbers; the conversation it opened (or null). */
  async start(studentId: number, phone: string | null): Promise<ChatConversationDto | null> {
    let out: ChatConversationDto | null = null;
    await this.act('start', async () => {
      out = await firstValueFrom(this.api.start({ studentId, clientKey: newClientKey(), ...(phone ? { phone } : {}) }));
      this.applyConversation(out);
      this.toast.success(this.i18n.t('chat.toast.started'));
    });
    return out;
  }

  /** The approved templates (once per visit; a failure is asked again next time). */
  async ensureTemplates(): Promise<ChatTemplateOption[] | null> {
    if (this.templatesState() === 'ready' || this.templatesState() === 'loading') return this.templates();
    this.templatesState.set('loading');
    try {
      this.templates.set(await firstValueFrom(this.api.templates()));
      this.templatesState.set('ready');
    } catch {
      this.templatesState.set('failed');
    }
    return this.templates();
  }

  /** The assignees' list, when the API has one (see CHAT_ASSIGNEES_PATH). */
  async ensureAssignees(): Promise<void> {
    const req = this.api.assignees();
    if (!req || this.apiAssignees()) return;
    try {
      this.apiAssignees.set(await firstValueFrom(req));
    } catch {
      // the picker keeps the user and the assignees seen
    }
  }

  /**
   * The menu's «محادثات واتساب» count after a read (the API's badge hint is debounced): the notifications store's
   * refresh — `refreshBadges()` once the lead adds it (W2's contract request), until then its engine's own loader.
   */
  private refreshBadges(): void {
    const n = this.notif as unknown as { refreshBadges?: () => unknown; engine?: { loadBadges?: () => unknown } };
    try {
      if (typeof n.refreshBadges === 'function') void n.refreshBadges();
      else void n.engine?.loadBadges?.();
    } catch {
      // the debounced hint brings it anyway
    }
  }

  /** A toast for a refused request — except the subscription gate's 402, which the HTTP interceptor already explains. */
  report(e: unknown): void {
    if (e instanceof HttpErrorResponse && isAccess402(e.status, errorCode(e))) return;
    this.toast.error(e);
  }

  /* ================================================================ media */

  /** A media object's blob URL (fetched once per visit, with the Authorization header; revoked when leaving /chat). */
  mediaUrl(mediaId: number): Promise<string> {
    let p = this.blobs.get(mediaId);
    if (!p) {
      p = firstValueFrom(this.api.media(mediaId)).then((b) => this.objectUrl(b));
      p.catch(() => this.blobs.delete(mediaId));
      this.blobs.set(mediaId, p);
    }
    return p;
  }

  /** «تنزيل»: the file under its own name. */
  async download(mediaId: number, filename: string): Promise<void> {
    try {
      const url = await this.mediaUrl(mediaId);
      const a = this.doc.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      this.doc.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      this.report(e);
    }
  }

  private objectUrl(b: Blob): string {
    const url = URL.createObjectURL(b);
    this.blobUrls.add(url);
    return url;
  }

  private revokePreview(l: LocalSend): void {
    if (l.previewUrl && this.blobUrls.delete(l.previewUrl)) URL.revokeObjectURL(l.previewUrl);
  }

  private dispose(): void {
    this.destroyed = true;
    if (this.eventTimer) clearTimeout(this.eventTimer);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.stopPolling();
    for (const u of this.blobUrls) URL.revokeObjectURL(u);
    this.blobUrls.clear();
    this.blobs.clear();
  }
}
