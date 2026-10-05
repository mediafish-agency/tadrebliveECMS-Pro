/**
 * Server-sent events over `fetch` (the notification stream needs an `Authorization` header, which `EventSource`
 * cannot send). A WHATWG-conformant line parser: chunks may split anywhere (inside a field, between the CR and LF of
 * a CRLF), lines end in LF, CRLF or a lone CR, `data` lines join with LF, comments (`: ping`) are skipped, `id`
 * persists across events (the last event id), an event without data is not dispatched, and a block cut off by the
 * end of the stream is dropped.
 */

/** One dispatched event: its type (`message` when the server sent no `event:` line), data and the last event id. */
export interface SseMessage {
  event: string;
  data: string;
  /** the stream's last event id when this event was dispatched ('' = none yet) */
  id: string;
}

export interface SseHandlers {
  message(m: SseMessage): void;
  /** a `retry: <ms>` field */
  retry?(ms: number): void;
}

export class SseParser {
  /** the stream's last event id (set by `id:` lines, kept across events) */
  lastEventId = '';
  private buf = '';
  private started = false;
  private event = '';
  private data: string[] = [];
  private hasData = false;

  constructor(private readonly on: SseHandlers) {}

  /** Feed the next decoded chunk. */
  push(chunk: string): void {
    if (!chunk) return;
    if (!this.started) {
      this.started = true;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1); // a leading BOM is not part of the stream
    }
    this.buf += chunk;
    let start = 0;
    const n = this.buf.length;
    for (let i = 0; i < n; i++) {
      const c = this.buf.charCodeAt(i);
      if (c !== 10 && c !== 13) continue;
      // a CR as the very last character may be the first half of a CRLF split across chunks: wait for the next one
      if (c === 13 && i === n - 1) break;
      this.line(this.buf.slice(start, i));
      if (c === 13 && this.buf.charCodeAt(i + 1) === 10) i++;
      start = i + 1;
    }
    this.buf = this.buf.slice(start);
  }

  /** The stream ended: a trailing lone CR still ends its line; an event without its blank line is discarded. */
  end(): void {
    if (this.buf.endsWith('\r')) this.line(this.buf.slice(0, -1));
    this.buf = '';
    this.reset();
  }

  private line(line: string): void {
    if (line === '') return this.dispatch();
    if (line.charCodeAt(0) === 58) return; // ':' comment (heartbeat)
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.charCodeAt(0) === 32) value = value.slice(1);
    switch (field) {
      case 'event':
        this.event = value;
        break;
      case 'data':
        this.data.push(value);
        this.hasData = true;
        break;
      case 'id':
        if (!value.includes('\0')) this.lastEventId = value;
        break;
      case 'retry':
        if (/^\d+$/.test(value)) this.on.retry?.(Number(value));
        break;
      default: // unknown fields are ignored
    }
  }

  private dispatch(): void {
    if (this.hasData) this.on.message({ event: this.event || 'message', data: this.data.join('\n'), id: this.lastEventId });
    this.reset();
  }

  private reset(): void {
    this.event = '';
    this.data = [];
    this.hasData = false;
  }
}

/**
 * Read a text stream into the parser until it ends. `onChunk` runs for every chunk (heartbeats included), so a caller
 * can keep a no-bytes watchdog. Rejects with the reader's error (network drop, abort).
 */
export async function readSse(body: ReadableStream<string>, parser: SseParser, onChunk?: () => void): Promise<void> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk?.();
      parser.push(value);
    }
    parser.end();
  } finally {
    reader.releaseLock();
  }
}
