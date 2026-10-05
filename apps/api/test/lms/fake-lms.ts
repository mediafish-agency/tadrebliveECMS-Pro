/**
 * In-process fake LMS for the specs: the stateful FakeLms of fake-lms-server.ts behind a `fetch` the LmsClient takes
 * (`new LmsClient(creds, { fetch: fake.fetch })`, or drainCenter(…, { fetch })). Faults (`fake.faults.push(...)`) make
 * a call time out / fail after (or before) it ran, like a lost answer. The clock is `fake.advance(sec)`.
 */
import { FakeLms, fakeRpcError, type FakeFault } from './fake-lms-server.js';

export { FakeLms, type FakeFault };

export interface InProcessFake {
  lms: FakeLms;
  fetch: typeof globalThis.fetch;
  /** the URL the fetch answers (anything works; kept for clarity) */
  url: string;
  /** every Authorization header seen (to prove the secret only travels there) */
  authHeaders: string[];
}

export function fakeLms(lms: FakeLms = new FakeLms()): InProcessFake {
  const authHeaders: string[] = [];
  const fetchImpl = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal ?? null;
    if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError');
    const headers = new Headers(init?.headers);
    const auth = headers.get('authorization');
    if (auth) authHeaders.push(auth);
    let body: unknown;
    try {
      body = JSON.parse(String(init?.body ?? ''));
    } catch {
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const callname = String((body as { params?: { callname?: unknown } })?.params?.callname ?? '');
    const fault = lms.takeFault(callname);
    if (fault?.mode === 'delay') await new Promise((r) => setTimeout(r, fault.delayMs ?? 50));
    const answer = !fault || fault.applied || fault.mode === 'delay' ? lms.handle(body, auth) : null;
    if (fault && fault.mode !== 'delay') {
      switch (fault.mode) {
        case 'timeout': throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        case 'network':
        case 'drop': throw new TypeError('fetch failed');
        case 'http': return new Response('Bad Gateway', { status: 502 });
        case 'rpc': return Response.json(fakeRpcError(body));
        case 'answer': return Response.json(lms.answerOf(body, fault));
        case 'nonjson': return new Response('<html>maintenance</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      }
    }
    return Response.json(answer);
  };
  return { lms, fetch: fetchImpl as typeof globalThis.fetch, url: 'http://fake-lms.invalid/lms/api/developer', authHeaders };
}
