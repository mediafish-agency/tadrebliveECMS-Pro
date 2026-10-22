import { describe, expect, it, vi } from 'vitest';
import { SseParser, readSse, type SseMessage } from './sse';

function parse(chunks: string[], end = true): { messages: SseMessage[]; retries: number[]; parser: SseParser } {
  const messages: SseMessage[] = [];
  const retries: number[] = [];
  const parser = new SseParser({ message: (m) => messages.push(m), retry: (ms) => retries.push(ms) });
  for (const c of chunks) parser.push(c);
  if (end) parser.end();
  return { messages, retries, parser };
}

/** every way of cutting `s` into two chunks, plus one character per chunk */
function cuts(s: string): string[][] {
  const out: string[][] = [[...s]];
  for (let i = 0; i <= s.length; i++) out.push([s.slice(0, i), s.slice(i)]);
  return out;
}

const STREAM = 'event: hello\ndata: {"unread":2,"lastId":7}\n\n: ping\n\nid: 8\nevent: notification\ndata: {"item":{"id":8}}\n\n';

describe('SseParser', () => {
  it('reads event, data and id; skips comments', () => {
    const { messages, parser } = parse([STREAM]);
    expect(messages).toEqual([
      { event: 'hello', data: '{"unread":2,"lastId":7}', id: '' },
      { event: 'notification', data: '{"item":{"id":8}}', id: '8' },
    ]);
    expect(parser.lastEventId).toBe('8');
  });

  it('gives the same events however the stream is chunked (every split point, one char per chunk)', () => {
    const expected = parse([STREAM]).messages;
    for (const chunks of cuts(STREAM)) expect(parse(chunks).messages).toEqual(expected);
  });

  it('CRLF, lone CR and LF line endings all work, also mixed', () => {
    const crlf = STREAM.replace(/\n/g, '\r\n');
    const cr = STREAM.replace(/\n/g, '\r');
    const expected = parse([STREAM]).messages;
    expect(parse([crlf]).messages).toEqual(expected);
    expect(parse([cr]).messages).toEqual(expected);
    expect(parse(['event: a\r\ndata: 1\n\r\n']).messages).toEqual([{ event: 'a', data: '1', id: '' }]);
  });

  it('a CRLF split between two chunks is one line break, not a line end plus a blank line', () => {
    // were the LF read as its own blank line, «a» and «b» would be two events
    const { messages } = parse(['data: a\r', '\ndata: b\r', '\n\r', '\n']);
    expect(messages).toEqual([{ event: 'message', data: 'a\nb', id: '' }]);
    for (const chunks of cuts('data: a\r\ndata: b\r\n\r\n')) expect(parse(chunks).messages).toEqual(messages);
  });

  it('a lone CR at the end of a chunk followed by another line is a line end', () => {
    expect(parse(['data: x\r', 'data: y\r\r']).messages).toEqual([{ event: 'message', data: 'x\ny', id: '' }]);
  });

  it('joins multi-line data with LF and keeps empty data lines', () => {
    expect(parse(['data: one\ndata:\ndata: three\n\n']).messages[0]!.data).toBe('one\n\nthree');
  });

  it('removes one space after the colon only; a field without a colon has an empty value', () => {
    expect(parse(['data:x\n\n', 'data:  y\n\n', 'data\n\n']).messages.map((m) => m.data)).toEqual(['x', ' y', '']);
  });

  it('an event without data is not dispatched; the type defaults to message and resets after each event', () => {
    const { messages } = parse(['event: ignored\n\n', 'data: a\n\n', 'event: bye\ndata: {}\n\n', 'data: b\n\n']);
    expect(messages.map((m) => m.event)).toEqual(['message', 'bye', 'message']);
  });

  it('the last event id persists across events; an id with NUL is ignored', () => {
    const { messages } = parse(['id: 5\ndata: a\n\n', 'data: b\n\n', 'id: 6\0x\ndata: c\n\n']);
    expect(messages.map((m) => m.id)).toEqual(['5', '5', '5']);
  });

  it('ignores unknown fields and reports retry', () => {
    const { messages, retries } = parse(['foo: bar\nretry: 3000\nretry: soon\ndata: a\n\n']);
    expect(messages).toHaveLength(1);
    expect(retries).toEqual([3000]);
  });

  it('strips a leading byte order mark once', () => {
    expect(parse(['\ufeffdata: a\n\n']).messages[0]!.data).toBe('a');
    expect(parse(['\ufeff', 'data: a\n\n']).messages[0]!.data).toBe('a');
  });

  it('drops an event cut off by the end of the stream', () => {
    expect(parse(['data: a\n\ndata: half']).messages.map((m) => m.data)).toEqual(['a']);
    expect(parse(['data: a\n\ndata: half\n']).messages.map((m) => m.data)).toEqual(['a']);
  });

  it('handles Arabic and emoji text split anywhere (already decoded)', () => {
    const s = 'data: {"t":"تم تحصيل دفعة ✓"}\n\n';
    for (const chunks of cuts(s)) expect(parse(chunks).messages[0]!.data).toBe('{"t":"تم تحصيل دفعة ✓"}');
  });
});

describe('readSse', () => {
  it('feeds a decoded byte stream (UTF-8 split inside a character) and reports every chunk', async () => {
    const bytes = new TextEncoder().encode(': ping\n\ndata: مرحبا\n\n');
    const chunks = [bytes.slice(0, 9), bytes.slice(9, 17), bytes.slice(17)];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(ch);
        c.close();
      },
    });
    const messages: SseMessage[] = [];
    const onChunk = vi.fn();
    await readSse(body.pipeThrough(new TextDecoderStream()), new SseParser({ message: (m) => messages.push(m) }), onChunk);
    expect(messages).toEqual([{ event: 'message', data: 'مرحبا', id: '' }]);
    expect(onChunk.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects when the stream errors (a dropped connection)', async () => {
    const body = new ReadableStream<string>({
      start(c) {
        c.enqueue('data: a\n\n');
        c.error(new TypeError('network error'));
      },
    });
    await expect(readSse(body, new SseParser({ message: () => undefined }))).rejects.toThrow('network error');
  });
});
