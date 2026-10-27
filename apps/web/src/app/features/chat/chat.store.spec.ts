/**
 * W2 (Phase 5) «محادثات واتساب»: the store against a stand-in of C1's API (CHAT_PATHS) — the list (filters, the search
 * from two characters, the cursor), the thread (older pages, a 404), mark read (only a chat:reply holder, only while the
 * thread is on screen and the tab visible; the badges refreshed after it), the live side (`chat {c, k}` → the
 * conversation + the list's first page + the open thread's newest page; `deleted`; `wa_status` ticks; the catch-up after
 * a drop), the optimistic sends (text, template, file — the same clientKey on «إعادة الإرسال»), the actions' bodies, the
 * blob media, and the subscription gate's 402 left to the interceptor.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { CHAT_PATHS, type ChatConversationDto, type ChatMessageDto, type ChatMessagesPage } from '@ecms/shared';
import { apiError, chatHarness, conv, flush, lines, msg, noContent, staff, type Reply } from './chat-harness.testing';
import type { HttpRequest } from '@angular/common/http';

type Answer = (req: HttpRequest<unknown>) => Reply | Promise<Reply>;

const page = (items: ChatConversationDto[], next: string | null = null) => ({ items, next });
const thread = (c: ChatConversationDto, items: ChatMessageDto[], before: number | null = null): ChatMessagesPage => ({ conversation: c, items, before });

/** A small API: conversations by id, a thread per conversation, and overrides per request line. */
function api(world: { list?: ChatConversationDto[]; threads?: Record<number, ChatMessageDto[]>; extra?: Answer }): Answer {
  return (req) => {
    const extra = world.extra?.(req);
    if (extra !== undefined) return extra;
    const path = req.url;
    const list = world.list ?? [];
    if (req.method === 'GET' && path === CHAT_PATHS.conversations) return page(list);
    const m = /^\/api\/chat\/conversations\/(\d+)(\/messages|\/read)?$/.exec(path);
    if (m) {
      const c = list.find((x) => x.id === Number(m[1]));
      if (!c) return apiError(404, 'chat_not_found');
      if (m[2] === '/messages' && req.method === 'GET') return thread(c, world.threads?.[c.id] ?? []);
      if (m[2] === '/read') return { ...c, unread: 0 };
      if (!m[2] && req.method === 'GET') return c;
    }
    return apiError(500, 'unexpected');
  };
}

describe('the list: filters, search, pages', () => {
  it('loads «الكل» first; a filter reloads; the search goes from two characters (and back at once when cleared)', async () => {
    const h = chatHarness(api({ list: [conv(1), conv(2)] }));
    await h.store.loadList();
    expect(h.store.list().map((c) => c.id)).toEqual([1, 2]);
    h.store.setFilter('unread');
    await flush();
    h.store.setQuery('م');
    await flush();
    h.store.setQuery('مريم');
    await flush();
    h.store.setQuery('');
    await flush();
    expect(lines(h.requests)).toEqual([
      'GET /api/chat/conversations?filter=all',
      'GET /api/chat/conversations?filter=unread',
      `GET /api/chat/conversations?filter=unread&q=${encodeURIComponent('مريم')}`,
      'GET /api/chat/conversations?filter=unread',
    ]);
    expect(h.store.searching()).toBeNull();
  });

  it('the next page by its cursor (the search kept), appended; a failure says so and keeps the rows', async () => {
    let fail = false;
    const h = chatHarness((req) => {
      if (req.params.get('cursor')) return fail ? apiError(500) : page([conv(3), conv(2)], null);
      return page([conv(1), conv(2)], '1760000000000000_2');
    });
    await h.store.loadList();
    await h.store.loadMore();
    expect(h.store.list().map((c) => c.id)).toEqual([1, 2, 3]);
    expect(h.store.next()).toBeNull();
    expect(h.requests[1]!.urlWithParams).toBe('/api/chat/conversations?filter=all&cursor=1760000000000000_2');
    fail = true;
    h.store.next.set('x_1');
    await h.store.loadMore();
    expect(h.store.listMore()).toBe('failed');
    expect(h.store.list()).toHaveLength(3);
  });

  it('a failed load is «تعذّر تحميل المحادثات» with a retry', async () => {
    let ok = false;
    const h = chatHarness(() => (ok ? page([conv(1)]) : apiError(503)));
    await h.store.loadList();
    expect(h.store.listState()).toBe('failed');
    ok = true;
    await h.store.loadList();
    expect(h.store.listState()).toBe('ready');
  });
});

describe('the open conversation', () => {
  it('opens: the newest page, the head from the answer; older pages by `before`; a missing one is «المحادثة غير موجودة»', async () => {
    const c = conv(1, { profileName: 'Mona' });
    const h = chatHarness((req) => {
      if (req.url === CHAT_PATHS.messages(1)) return req.params.get('before') ? thread(c, [msg(1), msg(2)], null) : thread(c, [msg(3), msg(4)], 3);
      return apiError(404, 'chat_not_found');
    });
    await h.store.open(1);
    expect(h.store.threadState()).toBe('ready');
    expect(h.store.conversation()?.profileName).toBe('Mona');
    expect(h.store.messages().map((m) => m.id)).toEqual([3, 4]);
    await h.store.loadOlder();
    expect(h.store.messages().map((m) => m.id)).toEqual([1, 2, 3, 4]);
    expect(h.store.before()).toBeNull();
    expect(lines(h.requests)).toEqual(['GET /api/chat/conversations/1/messages', 'GET /api/chat/conversations/1/messages?before=3']);
    await h.store.open(9);
    expect(h.store.threadState()).toBe('missing');
  });

  it('marks read only for a chat:reply holder, while the thread is on screen and the tab visible — then the badges', async () => {
    const c = conv(1, { unread: 2 });
    const h = chatHarness(api({ list: [c], threads: { 1: [msg(1)] } }));
    await h.store.loadList();
    await h.store.open(1);
    await flush();
    expect(h.requests.some((r) => r.url === CHAT_PATHS.read(1))).toBe(false); // not on screen yet
    h.store.setVisible(false);
    h.store.setThreadShown(true);
    await flush();
    expect(h.requests.some((r) => r.url === CHAT_PATHS.read(1))).toBe(false); // the tab is hidden
    h.store.setVisible(true);
    await flush();
    expect(h.requests.filter((r) => r.url === CHAT_PATHS.read(1) && r.method === 'POST')).toHaveLength(1);
    expect(h.store.conversation()?.unread).toBe(0);
    expect(h.store.list()[0]!.unread).toBe(0);
    expect(h.badgeLoads).toBe(1);
  });

  it('a reader (chat:read without chat:reply) never posts read (it would be refused)', async () => {
    const h = chatHarness(api({ list: [conv(1, { unread: 2 })], threads: { 1: [msg(1)] } }), staff(['chat:read']));
    await h.store.loadList();
    h.store.setThreadShown(true);
    await h.store.open(1);
    await flush();
    expect(h.requests.some((r) => r.url === CHAT_PATHS.read(1))).toBe(false);
    expect(h.store.can()).toEqual({ read: true, reply: false, manage: false });
  });

  it('a refused read is not tried again in a loop (until a new message arrives)', async () => {
    const h = chatHarness(api({ list: [conv(1, { unread: 1 })], threads: { 1: [msg(1)] }, extra: (r) => (r.url === CHAT_PATHS.read(1) ? apiError(500) : undefined) }));
    h.store.setThreadShown(true);
    await h.store.open(1);
    await flush();
    h.store.setVisible(true);
    h.store.maybeMarkRead();
    await flush();
    expect(h.requests.filter((r) => r.url === CHAT_PATHS.read(1))).toHaveLength(1);
  });
});

describe('the live side: `chat {c, k}` and `wa_status`', () => {
  it('a message in the open conversation: the row, the list\'s first page and the thread\'s newest page; a new inbound one is announced', async () => {
    const world = { list: [conv(1), conv(2)], threads: { 1: [msg(1)] } as Record<number, ChatMessageDto[]> };
    const h = chatHarness(api(world));
    await h.store.loadList();
    await h.store.open(1);
    const heard: number[][] = [];
    h.store.arrivals.subscribe((l) => heard.push(l.map((m) => m.id)));
    world.threads[1] = [msg(1), msg(2), msg(3, { direction: 'out', status: 'sent', source: 'chat' })];
    world.list = [conv(1, { lastPreview: 'شكرًا', lastMessageAt: new Date().toISOString() }), conv(2)];
    h.requests.length = 0;
    h.chat$.next({ c: 1, k: 'message' });
    h.chat$.next({ c: 1, k: 'status' });
    await flush();
    expect(lines(h.requests).sort()).toEqual([
      'GET /api/chat/conversations/1',
      'GET /api/chat/conversations/1/messages',
      'GET /api/chat/conversations?filter=all',
    ]);
    expect(h.store.messages().map((m) => m.id)).toEqual([1, 2, 3]);
    expect(heard).toEqual([[2]]);
    expect(h.store.list()[0]!.lastPreview).toBe('شكرًا');
  });

  it('another conversation: its row moves; the thread is not fetched; a new conversation enters from the first page', async () => {
    const world = { list: [conv(1), conv(2)] };
    const h = chatHarness(api(world));
    await h.store.loadList();
    world.list = [conv(3, { lastMessageAt: new Date().toISOString() }), conv(2, { lastMessageAt: new Date(Date.now() - 1000).toISOString(), unread: 1 }), conv(1)];
    h.requests.length = 0;
    h.chat$.next({ c: 2, k: 'message' });
    await flush();
    expect(h.requests.some((r) => r.url.endsWith('/messages'))).toBe(false);
    expect(h.store.list().map((c) => [c.id, c.unread])).toEqual([[3, 0], [2, 1], [1, 0]]);
  });

  it('`deleted`: out of the list; the open one closes and the page is told (back to the list)', async () => {
    const h = chatHarness(api({ list: [conv(1), conv(2)], threads: { 1: [] } }));
    await h.store.loadList();
    await h.store.open(1);
    const gone: number[] = [];
    h.store.gone.subscribe((id) => gone.push(id));
    h.chat$.next({ c: 1, k: 'deleted' });
    expect(h.store.list().map((c) => c.id)).toEqual([2]);
    expect(h.store.selectedId()).toBeNull();
    expect(gone).toEqual([1]);
  });

  it('`wa_status` moves a tick up (never down) without a request', async () => {
    const h = chatHarness(api({ list: [conv(1)], threads: { 1: [msg(4, { direction: 'out', status: 'sent', source: 'chat' })] } }));
    await h.store.open(1);
    const before = h.requests.length;
    h.waStatus$.next({ messageId: 4, logId: null, status: 'read' });
    h.waStatus$.next({ messageId: 4, logId: null, status: 'delivered' });
    expect(h.store.messages()[0]!.status).toBe('read');
    expect(h.requests.length).toBe(before);
  });

  it('after a dropped stream (the hints are not replayed): the list\'s first page and the open thread again', async () => {
    const h = chatHarness(api({ list: [conv(1)], threads: { 1: [msg(1)] } }));
    await h.store.loadList();
    await h.store.open(1);
    h.store.onConnection('live');
    h.requests.length = 0;
    h.store.onConnection('retrying');
    h.store.onConnection('live');
    await flush();
    expect(lines(h.requests)).toEqual(['GET /api/chat/conversations?filter=all', 'GET /api/chat/conversations/1/messages']);
  });

  it('a hint for a conversation that is gone (404) removes it', async () => {
    const world = { list: [conv(1), conv(2)] };
    const h = chatHarness(api(world));
    await h.store.loadList();
    world.list = [conv(2)];
    h.chat$.next({ c: 1, k: 'state' });
    await flush();
    expect(h.store.list().map((c) => c.id)).toEqual([2]);
  });
});

describe('sending: optimistic, idempotent', () => {
  const open = conv(1, { windowOpenUntil: new Date(Date.now() + 3600_000).toISOString(), matches: [{ studentId: 4, name: 'مريم', code: 'S4', via: 'guardian', archived: false }] });

  it('text: the bubble at once, then the API\'s message; the body is {text, clientKey, replyTo}', async () => {
    let release!: (v: unknown) => void;
    const h = chatHarness(api({
      list: [open], threads: { 1: [msg(1)] },
      extra: (r) => (r.method === 'POST' && r.url === CHAT_PATHS.messages(1) ? new Promise((res) => (release = res)).then(() => msg(2, { direction: 'out', status: 'pending', source: 'chat', body: 'أهلًا' })) : undefined),
    }));
    await h.store.open(1);
    const sent = h.store.sendText('  أهلًا ', 1);
    await flush();
    expect(h.store.openPending()).toMatchObject([{ kind: 'text', text: 'أهلًا', state: 'sending', replyTo: 1 }]);
    const body = h.requests.at(-1)!.body as { text: string; clientKey: string; replyTo: number };
    expect(body).toMatchObject({ text: 'أهلًا', replyTo: 1 });
    expect(body.clientKey).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(body.clientKey).toBe(h.store.openPending()[0]!.key);
    release(null);
    await sent;
    expect(h.store.openPending()).toEqual([]);
    expect(h.store.messages().map((m) => m.id)).toEqual([1, 2]);
  });

  it('refused: the bubble says why; «إعادة الإرسال» sends the SAME clientKey; a closed window re-reads the conversation', async () => {
    let n = 0;
    const h = chatHarness(api({
      list: [open], threads: { 1: [] },
      extra: (r) => {
        if (r.method === 'POST' && r.url === CHAT_PATHS.messages(1)) return ++n === 1 ? apiError(409, 'wa_window_closed') : msg(9, { direction: 'out', status: 'pending', source: 'chat' });
        return undefined;
      },
    }));
    await h.store.open(1);
    await h.store.sendText('مرحبًا');
    const failed = h.store.openPending()[0]!;
    expect(failed).toMatchObject({ state: 'failed', code: 'wa_window_closed', error: 'ar:wa_window_closed' });
    await flush();
    expect(h.requests.filter((r) => r.method === 'GET' && r.url === CHAT_PATHS.conversation(1))).toHaveLength(1);
    await h.store.retry(failed.key);
    const posts = h.requests.filter((r) => r.method === 'POST' && r.url === CHAT_PATHS.messages(1));
    expect(posts.map((r) => (r.body as { clientKey: string }).clientKey)).toEqual([failed.key, failed.key]);
    expect(h.store.openPending()).toEqual([]);
  });

  it('a template (the window closed): {template, studentId, clientKey}, the preview as the bubble', async () => {
    const h = chatHarness(api({ list: [open], threads: { 1: [] }, extra: (r) => (r.method === 'POST' ? msg(3, { direction: 'out', kind: 'template', status: 'pending', source: 'chat' }) : undefined) }));
    await h.store.open(1);
    const p = h.store.sendTemplate('contact', 4, 'نود التواصل معكم…');
    expect(h.store.openPending()[0]).toMatchObject({ kind: 'template', template: 'contact', studentId: 4, text: 'نود التواصل معكم…' });
    await p;
    const body = h.requests.at(-1)!.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['clientKey', 'studentId', 'template']);
    expect(body).toMatchObject({ template: 'contact', studentId: 4 });
  });

  it('a file: multipart file + caption + clientKey (no caption on a voice note)', async () => {
    const h = chatHarness(api({ list: [open], threads: { 1: [] }, extra: (r) => (r.method === 'POST' && r.url === CHAT_PATHS.upload(1) ? msg(5, { direction: 'out', kind: 'document' }) : undefined) }));
    await h.store.open(1);
    await h.store.sendFile(new File(['%PDF-1.4'], 'جدول.pdf', { type: 'application/pdf' }), ' الجدول ');
    let form = h.requests.at(-1)!.body as FormData;
    expect((form.get('file') as File).name).toBe('جدول.pdf');
    expect(form.get('caption')).toBe('الجدول');
    expect(String(form.get('clientKey'))).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    await h.store.sendFile(new File(['OggS'], 'note.ogg', { type: 'audio/ogg' }), 'لن يُرسل');
    form = h.requests.at(-1)!.body as FormData;
    expect(form.get('caption')).toBeNull();
    expect(h.store.messages().map((m) => m.id)).toEqual([5]);
  });

  it('«إعادة الإرسال» of a message Meta refused: a new send of its text / its template', async () => {
    const h = chatHarness(api({ list: [open], threads: { 1: [] }, extra: (r) => (r.method === 'POST' ? msg(8, { direction: 'out' }) : undefined) }));
    await h.store.open(1);
    await h.store.resend(msg(6, { direction: 'out', status: 'failed', source: 'chat', body: 'نص' }));
    await h.store.resend(msg(7, { direction: 'out', kind: 'template', status: 'failed', source: 'chat', template: { kind: 'contact', name: 'n' }, studentId: 4, body: 'b' }));
    expect(h.requests.filter((r) => r.method === 'POST').map((r) => { const b = r.body as Record<string, unknown>; return b['text'] ?? b['template']; })).toEqual(['نص', 'contact']);
  });
});

describe('actions', () => {
  it('assign / unassign / close / reopen / opt-out / allow: PATCH bodies, the answer applied, «تم …» toasts', async () => {
    const c = conv(1);
    const h = chatHarness(api({
      list: [c], threads: { 1: [] },
      extra: (r) => (r.method === 'PATCH' ? { ...c, ...(r.body as object), assignedTo: (r.body as { assignTo?: number }).assignTo ? { id: 5, name: 'هالة' } : null } : undefined),
    }));
    await h.store.loadList();
    await h.store.open(1);
    await h.store.assign(5);
    expect(h.store.conversation()?.assignedTo?.id).toBe(5);
    await h.store.assign(null);
    await h.store.setClosed(true);
    await h.store.setClosed(false);
    await h.store.setOptedOut(true);
    await h.store.setOptedOut(false);
    expect(h.requests.filter((r) => r.method === 'PATCH').map((r) => r.body)).toEqual([
      { assignTo: 5 }, { assignTo: null }, { status: 'closed' }, { status: 'open' }, { optedOut: true }, { optedOut: false },
    ]);
    expect(h.toasts.map((t) => t.text)).toEqual([
      'chat.toast.assigned', 'chat.toast.unassigned', 'chat.toast.closed', 'chat.toast.reopened', 'chat.toast.optedOut', 'chat.toast.optedIn',
    ]);
  });

  it('a refused action is a toast with the API\'s reason (422 chat_assignee_invalid); one action at a time', async () => {
    const h = chatHarness(api({ list: [conv(1)], threads: { 1: [] }, extra: (r) => (r.method === 'PATCH' ? apiError(422, 'chat_assignee_invalid') : undefined) }));
    await h.store.open(1);
    const [a, b] = await Promise.all([h.store.assign(9), h.store.setClosed(true)]);
    expect([a, b]).toEqual([false, false]);
    expect(h.requests.filter((r) => r.method === 'PATCH')).toHaveLength(1);
    expect(h.toasts).toEqual([{ kind: 'error', text: 'ar:chat_assignee_invalid' }]);
  });

  it('the subscription gate\'s 402 is the interceptor\'s to explain: no second toast', async () => {
    const h = chatHarness(api({ list: [conv(1)], threads: { 1: [] }, extra: (r) => (r.method === 'PATCH' ? apiError(402, 'subscription_billing_only') : undefined) }));
    await h.store.open(1);
    await h.store.setClosed(true);
    expect(h.toasts).toEqual([]);
  });

  it('«حذف المحادثة»: DELETE, out of the list, «تم حذف المحادثة», back to the list', async () => {
    const h = chatHarness(api({ list: [conv(1), conv(2)], threads: { 1: [] }, extra: (r) => (r.method === 'DELETE' ? noContent() : undefined) }));
    await h.store.loadList();
    await h.store.open(1);
    const gone: number[] = [];
    h.store.gone.subscribe((id) => gone.push(id));
    expect(await h.store.remove()).toBe(true);
    expect(lines(h.requests).at(-1)).toBe('DELETE /api/chat/conversations/1');
    expect(h.store.list().map((c) => c.id)).toEqual([2]);
    expect(gone).toEqual([1]);
    expect(h.toasts.map((t) => t.text)).toEqual(['chat.toast.deleted']);
  });

  it('«محادثة جديدة»: POST start {studentId, phone, clientKey} → the conversation (in the list)', async () => {
    const started = conv(7, { lastMessageAt: new Date().toISOString() });
    const h = chatHarness(api({ list: [conv(1)], extra: (r) => (r.url === CHAT_PATHS.start ? started : undefined) }));
    await h.store.loadList();
    expect(await h.store.start(4, '+201012345678')).toEqual(started);
    const body = h.requests.at(-1)!.body as Record<string, unknown>;
    expect(body).toMatchObject({ studentId: 4, phone: '+201012345678' });
    expect(String(body['clientKey'])).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(h.store.list().map((c) => c.id)).toEqual([7, 1]);
  });

  it('the templates once per visit (a failure asked again); the assignees: the user and those seen', async () => {
    let fail = true;
    const h = chatHarness(api({
      list: [conv(1, { assignedTo: { id: 9, name: 'أحمد', avatar: null } })],
      extra: (r) => (r.url === CHAT_PATHS.templates ? (fail ? apiError(500) : [{ kind: 'contact', name: 'ecms_contact_v1', body: 'b' }]) : undefined),
    }));
    await h.store.ensureTemplates();
    expect(h.store.templatesState()).toBe('failed');
    fail = false;
    await h.store.ensureTemplates();
    await h.store.ensureTemplates();
    expect(h.requests.filter((r) => r.url === CHAT_PATHS.templates)).toHaveLength(2);
    await h.store.loadList();
    expect(h.store.assigneeOptions()).toEqual([{ id: 5, name: 'هالة سمير', avatar: null }, { id: 9, name: 'أحمد', avatar: null }]);
  });
});

describe('media blobs', () => {
  it('fetched once per object with the API\'s header (never a URL with a token), saved under its name', async () => {
    const h = chatHarness((r) => (r.url === CHAT_PATHS.mediaFile(3) ? new Blob(['x'], { type: 'application/pdf' }) : apiError(404)));
    const a = await h.store.mediaUrl(3);
    const b = await h.store.mediaUrl(3);
    expect(a).toBe(b);
    expect(a.startsWith('blob:')).toBe(true);
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]!.responseType).toBe('blob');
    expect(h.requests[0]!.urlWithParams).toBe('/api/chat/media/3');
    await h.store.download(3, 'جدول.pdf');
    expect(h.doc.created.at(-1)).toMatchObject({ href: a, download: 'جدول.pdf', clicked: true });
    h.destroy();
  });
});
