import { DOCUMENT, Injector, signal, type WritableSignal } from '@angular/core';
import { HttpBackend, HttpClient, HttpErrorResponse, HttpResponse, type HttpRequest } from '@angular/common/http';
import { Observable, Subject, of, throwError } from 'rxjs';
import type { ChatConversationDto, ChatMessageDto, ChatStreamEvent, SessionUser, WaBootFlags, WaStatusEvent } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NotificationsStore, type NotifConnection } from '../../core/notifications/notifications.store';
import { ChatApi } from '@ecms/client/chat/chat-api';
import { ChatStore } from './chat.store';

/**
 * OWNER: W2. The inbox specs' fixtures and harness (node, no TestBed — the repo's way: `import '@angular/compiler'` in
 * the spec, an Injector over a recording HttpBackend and stand-ins of the app services the store uses). Not part of the
 * app: only chat *.spec.ts import it.
 */

export const NOW = new Date('2026-10-15T15:00:00Z');

export function conv(id: number, patch: Partial<ChatConversationDto> = {}): ChatConversationDto {
  return {
    id, phone: `+2010000000${String(id).padStart(2, '0')}`, profileName: null, status: 'open', assignedTo: null, unread: 0,
    lastMessageAt: new Date(NOW.getTime() - id * 60_000).toISOString(), lastInboundAt: null, windowOpenUntil: null, lastPreview: null,
    optedOut: false, optOutSource: null, matches: [], ...patch,
  };
}

export function msg(id: number, patch: Partial<ChatMessageDto> = {}): ChatMessageDto {
  return {
    id, direction: 'in', kind: 'text', body: `m${id}`, template: null, media: null, location: null, reaction: null, replyTo: null,
    status: 'received', error: null, source: 'inbound', studentId: null, sentBy: null, at: new Date(NOW.getTime() - (100 - id) * 60_000).toISOString(),
    ...patch,
  };
}

export const apiError = (status: number, code?: string, details?: Record<string, unknown>) =>
  new HttpErrorResponse({ status, error: code ? { statusCode: status, code, message: { ar: `ar:${code}`, en: `en:${code}` }, ...(details ? { details } : {}) } : null });
export const noContent = () => new HttpResponse({ status: 204, body: null });

export type Reply = unknown;

export interface ChatHarness {
  store: ChatStore;
  injector: Injector;
  requests: HttpRequest<unknown>[];
  user: WritableSignal<SessionUser | null>;
  flags: WritableSignal<WaBootFlags | null>;
  chat$: Subject<ChatStreamEvent>;
  waStatus$: Subject<WaStatusEvent>;
  connection: WritableSignal<NotifConnection>;
  toasts: { kind: 'success' | 'error' | 'info'; text: string }[];
  badgeLoads: number;
  doc: { visibilityState: string; created: { href: string; download: string; clicked: boolean }[] };
  destroy(): void;
}

export const staff = (perms: string[], patch: Partial<SessionUser> = {}): SessionUser => ({
  id: 5, name: 'هالة سمير', login: '01000000005', kind: 'tenant', isOwner: false, roles: ['secretary'], perms, teacherId: null, avatar: null, settings: {}, ...patch,
} as SessionUser);

export const FLAGS: WaBootFlags = {
  available: true, active: true, paused: false, chat: true,
  kinds: { absence: 'api', due: 'api', result: 'api', result_student: 'api', exam: 'api', exam_student: 'api', portal_link: 'api' },
};

/** A store over a fake backend: `reply(req)` answers each request (a body, an apiError, noContent, or a Promise of one). */
export function chatHarness(reply: (req: HttpRequest<unknown>) => Reply | Promise<Reply>, me: SessionUser | null = staff(['chat:read', 'chat:reply'])): ChatHarness {
  const requests: HttpRequest<unknown>[] = [];
  const backend: HttpBackend = {
    handle: (req) => {
      requests.push(req);
      return new Observable((sub) => {
        Promise.resolve(reply(req)).then((r) => {
          const out = r instanceof HttpErrorResponse ? throwError(() => r) : r instanceof HttpResponse ? of(r) : of(new HttpResponse({ status: 200, body: r, url: req.url }));
          out.subscribe(sub);
        });
      });
    },
  };
  const user = signal<SessionUser | null>(me);
  const flags = signal<WaBootFlags | null>(FLAGS);
  const chat$ = new Subject<ChatStreamEvent>();
  const waStatus$ = new Subject<WaStatusEvent>();
  const connection = signal<NotifConnection>('live');
  const toasts: ChatHarness['toasts'] = [];
  const h = { badgeLoads: 0 };
  const doc = {
    visibilityState: 'visible',
    created: [] as { href: string; download: string; clicked: boolean }[],
    createElement: () => {
      const a = { href: '', download: '', rel: '', clicked: false, click() { this.clicked = true; }, remove() {} };
      doc.created.push(a);
      return a;
    },
    body: { appendChild: () => undefined },
  };
  const messageOf = (e: unknown): string => {
    const m = (e as HttpErrorResponse)?.error?.message;
    return m && typeof m === 'object' ? m.ar : 'errors.generic';
  };
  const injector = Injector.create({
    providers: [
      { provide: HttpBackend, useValue: backend },
      { provide: HttpClient, useValue: new HttpClient(backend) },
      { provide: AuthService, useValue: { user } },
      { provide: AppContext, useValue: { whatsapp: flags, tenant: signal({ nameAr: 'مركز النور', nameEn: null }) } },
      {
        provide: NotificationsStore,
        useValue: { chat$: chat$.asObservable(), waStatus$: waStatus$.asObservable(), connection, refreshBadges: async () => void h.badgeLoads++ },
      },
      {
        provide: Toast,
        useValue: {
          success: (text: string) => toasts.push({ kind: 'success', text }),
          info: (text: string) => toasts.push({ kind: 'info', text }),
          error: (e: unknown) => toasts.push({ kind: 'error', text: messageOf(e) }),
          message: messageOf,
        },
      },
      { provide: I18nService, useValue: { t: (k: string) => k, lang: signal('ar'), numerals: signal('latn'), locale: signal('ar-EG-u-nu-latn') } },
      { provide: DOCUMENT, useValue: doc },
      ChatApi,
      ChatStore,
    ],
  });
  const store = injector.get(ChatStore);
  store.timing.eventMs = 0;
  store.timing.searchMs = 0;
  store.timing.pollMs = 0;
  return {
    store, injector, requests, user, flags, chat$, waStatus$, connection, toasts, doc,
    get badgeLoads() {
      return h.badgeLoads;
    },
    destroy: () => (injector as unknown as { destroy(): void }).destroy(),
  };
}

/** Lets pending microtasks / zero timers (the fake backend, the stream's batch) settle. */
export const flush = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => setTimeout(r, 0));
};

/** The request lines of a harness: `GET /api/chat/conversations?filter=all`. */
export const lines = (reqs: readonly HttpRequest<unknown>[]): string[] => reqs.map((r) => `${r.method} ${r.urlWithParams}`);
