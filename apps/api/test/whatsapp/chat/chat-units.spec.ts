/**
 * C1's pure pieces: the media proxy's file names and Content-Disposition (no path, no quote / control / bidi character,
 * the SNIFFED type's extension, RFC 5987), which types show inline, the Meta message type of a stored file, the chat
 * template kinds, the list cursor, the search predicate's branches, and the live side (M1's core events → the `chat`
 * frames + the badge hint; the registration of the badge and the listeners by ChatModule).
 */
import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { chatUnreadBadge as registered } from '../../../src/whatsapp/contracts.js';
import { notificationHub } from '../../../src/modules/notifications/hub.js';
import { onCoreEvent } from '../../../src/whatsapp/chat/chat-live.js';
import { contentDisposition, isInlineType, safeFilename } from '../../../src/whatsapp/chat/chat-media.js';
import { cursorOf, searchSql } from '../../../src/whatsapp/chat/chat-read.js';
import { CHAT_TEMPLATE_KINDS, isChatTemplateKind } from '../../../src/whatsapp/chat/chat-templates.js';
import { mediaKindOf } from '../../../src/whatsapp/chat/chat-write.js';
import { ChatModule } from '../../../src/whatsapp/chat/chat.module.js';
import { emitWaCoreEvents, waConfigChanged } from '../../../src/whatsapp/core/wa-listeners.js';

describe('the media proxy\'s names', () => {
  it('safeFilename: the last path segment, no quote / control / bidi / reserved character, the sniffed type\'s extension, ≤ 120', () => {
    expect(safeFilename('../../etc/passwd', 1, 'text/plain')).toBe('passwd.txt');
    expect(safeFilename('C:\\Users\\x\\جدول "الحصص".html', 2, 'application/pdf')).toBe('جدول الحصص.pdf');
    expect(safeFilename('photo\u202Egpj.exe', 3, 'image/jpeg')).toBe('photogpj.jpg');
    expect(safeFilename('a\r\nContent-Type: text/html;.pdf', 4, 'application/pdf')).toBe('html.pdf');
    expect(safeFilename('a\r\nb: c;"d".pdf', 4, 'application/pdf')).toBe('ab cd.pdf');
    expect(safeFilename('.htaccess', 5, 'text/plain')).toBe('htaccess.txt');
    expect(safeFilename(null, 6, 'image/png')).toBe('media-6.png');
    expect(safeFilename('   ', 7, 'audio/ogg')).toBe('media-7.ogg');
    expect(safeFilename('x.bin', 8, 'application/x-unknown')).toBe('x.bin');
    expect(safeFilename('تقرير.docx', 9, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('تقرير.docx');
    const long = safeFilename(`${'ب'.repeat(300)}.pdf`, 10, 'application/pdf');
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('.pdf')).toBe(true);
  });

  it('contentDisposition: an ASCII fallback without quotes, the UTF-8 name per RFC 5987 (\' ( ) * escaped too)', () => {
    expect(contentDisposition('attachment', 'نتيجة.pdf')).toBe(`attachment; filename="_____.pdf"; filename*=UTF-8''${encodeURIComponent('نتيجة')}.pdf`);
    expect(contentDisposition('inline', "it's (1)*.jpg")).toBe(`inline; filename="it's (1)*.jpg"; filename*=UTF-8''it%27s%20%281%29%2A.jpg`);
    expect(contentDisposition('attachment', 'a\\b.txt')).toContain('filename="a_b.txt"');
  });

  it('inline only for images, audio and video of the allow-list; documents, text, svg, html are downloads', () => {
    for (const m of ['image/jpeg', 'image/png', 'image/webp', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr', 'video/mp4', 'video/3gpp']) expect(isInlineType(m), m).toBe(true);
    for (const m of ['application/pdf', 'text/plain', 'image/svg+xml', 'text/html', 'application/octet-stream', 'image/gif', 'audio/x-evil']) expect(isInlineType(m), m).toBe(false);
  });

  it('the Meta message type of a stored file', () => {
    expect(mediaKindOf('image/jpeg')).toBe('image');
    expect(mediaKindOf('image/png')).toBe('image');
    expect(mediaKindOf('audio/ogg')).toBe('audio');
    expect(mediaKindOf('video/3gpp')).toBe('video');
    expect(mediaKindOf('application/pdf')).toBe('document');
    expect(mediaKindOf('text/plain')).toBe('document');
  });
});

describe('templates, cursor, search', () => {
  it('only `contact` is a chat template (its parameters come from the conversation); never otp or a reminder', () => {
    expect(CHAT_TEMPLATE_KINDS).toEqual(['contact']);
    expect(isChatTemplateKind('contact')).toBe(true);
    for (const k of ['otp', 'absence', 'due', 'portal_link'] as const) expect(isChatTemplateKind(k)).toBe(false);
  });

  it('the cursor is `<µs>_<id>`', () => {
    expect(cursorOf({ cur: '1792345678901234', id: 42 })).toBe('1792345678901234_42');
  });

  it('the search predicate: words → students + the profile name; digits (≥ 4) → the number, a local 0… also as 20…; nothing → null', () => {
    const d = new PgDialect();
    const q = (s: string) => {
      const x = searchSql(s);
      return x ? d.sqlToQuery(x) : null;
    };
    const words = q('مريم أحمد')!;
    expect(words.sql).toContain('s.search_text like');
    expect(words.sql).toContain('ecms_norm(coalesce(c.profile_name');
    expect(words.sql).not.toContain('c.phone_e164 like');
    const digits = q('010 1234')!;
    expect(digits.params).toEqual(expect.arrayContaining(['%0101234%', '%20101234%']));
    expect(q('0020 1012')!.params).toEqual(expect.arrayContaining(['%00201012%', '%201012%']));
    expect(q('12')!.sql).not.toContain('c.phone_e164 like'); // too few digits for a number
    expect(q('%_')!.params).toEqual(expect.arrayContaining(['%\\%\\_%']));
    expect(q('  ')).toBeNull();
  });
});

describe('the live side', () => {
  it('core events → `chat {c, k}` to the inbox readers (the hub\'s default audience) + the badge hint for an inbound', () => {
    const hub = notificationHub();
    const b = vi.spyOn(hub, 'broadcast').mockImplementation(() => undefined);
    const badges = vi.spyOn(hub, 'badges').mockImplementation(() => undefined);
    onCoreEvent({ type: 'inbound', tenantId: 7, conversationId: 3, messageId: 9, kind: 'text' });
    onCoreEvent({ type: 'status', tenantId: 7, conversationId: 3, messageId: 9, status: 'delivered' });
    onCoreEvent({ type: 'media', tenantId: 7, conversationId: 4, mediaId: 2, status: 'stored' });
    expect(b.mock.calls).toEqual([[7, 'chat', { c: 3, k: 'message' }], [7, 'chat', { c: 3, k: 'status' }], [7, 'chat', { c: 4, k: 'message' }]]);
    expect(badges.mock.calls).toEqual([[7, { chat: true }]]);
    // a failing hub never throws into M1's core
    b.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => onCoreEvent({ type: 'status', tenantId: 7, conversationId: 3, messageId: 9, status: 'read' })).not.toThrow();
    b.mockRestore();
    badges.mockRestore();
  });

  it('ChatModule registers the badge and the listeners at init and removes them at destroy', async () => {
    const hub = notificationHub();
    const b = vi.spyOn(hub, 'broadcast').mockImplementation(() => undefined);
    const badges = vi.spyOn(hub, 'badges').mockImplementation(() => undefined);
    const m = new ChatModule();
    expect(await registered({} as never, 1)).toBeNull(); // nothing registered yet: no badge, no query
    m.onModuleInit();
    emitWaCoreEvents([{ type: 'status', tenantId: 5, conversationId: 1, messageId: 1, status: 'sent' }]);
    waConfigChanged(5);
    expect(b).toHaveBeenCalledWith(5, 'chat', { c: 1, k: 'status' });
    expect(badges).toHaveBeenCalledWith(5, { chat: true });
    m.onModuleDestroy();
    b.mockClear();
    emitWaCoreEvents([{ type: 'status', tenantId: 5, conversationId: 1, messageId: 1, status: 'sent' }]);
    expect(b).not.toHaveBeenCalled();
    expect(await registered({} as never, 1)).toBeNull();
    b.mockRestore();
    badges.mockRestore();
  });
});
