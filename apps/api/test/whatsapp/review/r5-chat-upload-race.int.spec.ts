/**
 * R5 review: two uploads with the SAME clientKey at the same moment (a double tap, a retried request) are one message —
 * and the losing upload's private copy and wa_media row must not be left behind (no row would ever reference them:
 * nothing but the 12-month purge would remove that copy of a guardian's file).
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { P, chatOn, inbound, key, openChatWorld, resetChat, rowsOf, type ChatWorld } from '../chat/chat-world.js';

const w: ChatWorld = await openChatWorld();

beforeEach(async () => {
  if (w.up) {
    await resetChat(w);
    await w.control('/__env', { pairSpacingMs: 0 });
  }
}, 30_000);
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const PDF = Buffer.from('%PDF-1.4\n% fake\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const upload = (id: number, clientKey: string) => {
  const fd = new FormData();
  fd.set('file', new Blob([new Uint8Array(PDF)], { type: 'application/pdf' }), 'جدول.pdf');
  fd.set('clientKey', clientKey);
  return w.call('POST', `/api/chat/conversations/${id}/media`, { raw: fd });
};

describe.skipIf(!w.up)('R5: concurrent uploads of one clientKey', () => {
  it('answer the same message and leave exactly one stored copy', async () => {
    await chatOn(w);
    const { row } = await inbound(w, { from: P.guardian, text: 'أرسل الجدول' });
    const k = key();
    const [a, b, c] = await Promise.all([upload(row.conversation_id, k), upload(row.conversation_id, k), upload(row.conversation_id, k)]);
    for (const r of [a, b, c]) expect(r.status, r.text).toBe(200);
    expect(new Set([a.json.id, b.json.id, c.json.id]).size).toBe(1);
    expect(await rowsOf(w.a, sql`select id from wa_messages where direction = 'out'`)).toHaveLength(1);
    const media = await rowsOf(w.a, sql`select id, storage_key from wa_media where direction = 'out'`);
    expect(media).toHaveLength(1);
    const [msg] = await rowsOf(w.a, sql`select media_id from wa_messages where direction = 'out'`);
    expect(msg.media_id).toBe(media[0].id);
    // no stray object in the private store either (the center's prefix holds the one copy)
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
    walk(w.mediaDir);
    expect(files.filter((f) => f.includes(`/wa/out/`))).toHaveLength(1);
  });
});
