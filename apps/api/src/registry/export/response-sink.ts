import { once } from 'node:events';
import type { Writable } from 'node:stream';

/** The download stopped before the end: the client went away, the response failed, or the time budget ran out. */
export class DownloadAborted extends Error {
  constructor(readonly reason: 'closed' | 'timeout' | 'error', cause?: unknown) {
    super(`download aborted (${reason})`, cause === undefined ? undefined : { cause });
    this.name = 'DownloadAborted';
  }
}

/** An HTTP response (Express Response / ServerResponse are Writables) or a PassThrough in tests. */
export type DownloadTarget = Writable;

/**
 * A streamed download into an HTTP response that never waits forever. Every wait (backpressure 'drain', the
 * final 'finish', a commit that resolves on 'finish') also ends as soon as the response closes early, errors, or
 * the time budget runs out; the work then stops with DownloadAborted and its resources (e.g. a semaphore slot)
 * are released. Without this, a client that cancels a download leaves the writer waiting for a 'drain' or
 * 'finish' that a destroyed response never emits.
 */
export class ResponseSink {
  private readonly ac = new AbortController();
  private readonly timer: NodeJS.Timeout | null;
  private readonly onClose = () => {
    if (!this.res.writableFinished) this.abort(new DownloadAborted('closed'));
  };
  private readonly onError = (err: unknown) => this.abort(new DownloadAborted('error', err));

  constructor(readonly res: DownloadTarget, opts: { timeoutMs?: number } = {}) {
    res.on('close', this.onClose);
    res.on('error', this.onError);
    this.timer = opts.timeoutMs ? setTimeout(() => this.abort(new DownloadAborted('timeout')), opts.timeoutMs) : null;
    this.timer?.unref();
    if (res.destroyed && !res.writableFinished) this.abort(new DownloadAborted('closed'));
  }

  /** Aborts when the download can no longer complete. */
  get signal(): AbortSignal {
    return this.ac.signal;
  }

  get aborted(): boolean {
    return this.ac.signal.aborted;
  }

  throwIfAborted(): void {
    if (this.aborted) throw this.ac.signal.reason;
  }

  /** res.write honoring backpressure. */
  async write(chunk: string | Buffer): Promise<void> {
    this.throwIfAborted();
    if (!this.res.write(chunk)) await this.drained(true);
  }

  /** Wait until the response buffer has room again (no-op when it has). For writers that pipe into `res`. */
  async drained(force = false): Promise<void> {
    this.throwIfAborted();
    if (!force && !this.res.writableNeedDrain) return;
    await this.until(once(this.res, 'drain', { signal: this.ac.signal }));
  }

  /**
   * Backpressure for writers that buffer and compress on their own (exceljs' WorkbookWriter): give the event loop a
   * turn — compressed bytes reach the response, and a 'close' of the client is seen — then wait for room. Without the
   * turn, a data source that never waits on I/O would starve the loop: no 'close', no 'drain', unbounded buffering.
   */
  async breathe(): Promise<void> {
    this.throwIfAborted();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await this.drained();
  }

  /** Wait for `p`, or reject with DownloadAborted as soon as the download is aborted. */
  async until<T>(p: Promise<T>): Promise<T> {
    this.throwIfAborted();
    const signal = this.ac.signal;
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([p, aborted]);
    } catch (e) {
      if (signal.aborted) throw signal.reason; // e.g. the AbortError of events.once → our reason
      throw e;
    } finally {
      signal.removeEventListener('abort', onAbort);
      p.catch(() => undefined); // a loser that rejects later must not surface as unhandled
    }
  }

  /** Iterate `src`, but stop waiting for its next item as soon as the download is aborted (e.g. a stalled query). */
  async *iterate<T>(src: AsyncIterable<T>): AsyncGenerator<T> {
    const it = src[Symbol.asyncIterator]();
    try {
      for (;;) {
        const r = await this.until(it.next());
        if (r.done) return;
        yield r.value;
      }
    } finally {
      void Promise.resolve(it.return?.()).catch(() => undefined);
    }
  }

  /** End the response and wait until it is flushed. */
  async end(): Promise<void> {
    this.throwIfAborted();
    const finished = once(this.res, 'finish', { signal: this.ac.signal });
    this.res.end();
    if (!this.res.writableFinished) await this.until(finished);
    else finished.catch(() => undefined);
  }

  /** Detach from the response; destroy it when it did not complete (the client sees a cut download, not a valid file). */
  close(): void {
    this.dispose();
    // no error argument: an 'error' emitted on a response nobody listens to any more would crash the process
    if (!this.res.writableFinished && !this.res.destroyed) this.res.destroy();
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.res.off('close', this.onClose);
    this.res.off('error', this.onError);
  }

  private abort(reason: DownloadAborted): void {
    if (!this.aborted) this.ac.abort(reason);
  }
}
