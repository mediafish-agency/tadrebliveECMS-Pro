/**
 * M1's pure parts (no database): the Graph client's classification (definite / ambiguous, retryable, the pause codes)
 * and its secrecy (no token, no App Secret, no URL in an error), the env-only base URL, the media URL allow-list (no
 * token off Meta's hosts), the type sniffing allow-list, the webhook's route filter (other WABA / phone, old events),
 * Meta's signature check, the inbound message shapes, the media retry schedule, the read_only "widen" rule.
 */
import '../../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { WA_LIMITS } from '@ecms/shared';
import { WaGraphClient, isMetaMediaUrl, pauseOf, scrubGraphText } from '../../../src/whatsapp/core/graph.js';
import { filterForRoute, metaSignature, safeEqual, verifyMetaSignature } from '../../../src/whatsapp/core/wa-hook.service.js';
import { inboundShape, isOptOutKeyword } from '../../../src/whatsapp/core/wa-inbound.js';
import { mediaRetryDelaySec, sniffMedia } from '../../../src/whatsapp/core/wa-media.js';
import { outboxBackoffSec, pairWaitSec } from '../../../src/whatsapp/core/wa-outbox.js';
import { templateKindOf } from '../../../src/whatsapp/core/wa-processor.js';
import { waSettingsWiden } from '../../../src/whatsapp/core/wa-settings.service.js';

const TOKEN = 'EAAsecretTokenValue1234567890abcdef';
const SECRET = 'c'.repeat(32);

/** A client over a scripted fetch; records what was sent. */
function client(answer: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const seen: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ url, init: init ?? {} });
    return answer(url, init ?? {});
  }) as typeof fetch;
  return { g: new WaGraphClient({ baseUrl: 'https://graph.example.test', version: 'v26.0', fetch: fetchImpl }), seen };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const graphErr = (status: number, code: number, extra: Record<string, unknown> = {}) => json(status, { error: { message: `boom ${TOKEN}`, type: 'OAuthException', code, ...extra } });
const thrower = (e: unknown) => () => {
  throw e;
};

describe('the Graph client: classification', () => {
  it('ok, with the env-free base URL + version, a Bearer token and no redirect', async () => {
    const { g, seen } = client(() => json(200, { messages: [{ id: 'wamid.1' }] }));
    const r = await g.call('POST', '123/messages', { auth: { token: TOKEN }, json: { a: 1 }, write: true });
    expect(r).toEqual({ ok: true, status: 200, data: { messages: [{ id: 'wamid.1' }] } });
    expect(seen[0]!.url.toString()).toBe('https://graph.example.test/v26.0/123/messages');
    expect(seen[0]!.init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect((seen[0]!.init.headers as Record<string, string>)['authorization']).toBe(`Bearer ${TOKEN}`);
  });

  it('the app token goes as access_token (query for GET, body for POST), never in a header', async () => {
    const { g, seen } = client(() => json(200, { data: {} }));
    await g.call('GET', 'debug_token', { auth: { app: { appId: '1', appSecret: SECRET } }, query: { input_token: TOKEN } });
    expect(seen[0]!.url.searchParams.get('access_token')).toBe(`1|${SECRET}`);
    await g.call('POST', '1/subscriptions', { auth: { app: { appId: '1', appSecret: SECRET } }, json: { object: 'x' } });
    expect(JSON.parse(String(seen[1]!.init.body))).toEqual({ object: 'x', access_token: `1|${SECRET}` });
    expect(seen[1]!.url.search).toBe('');
  });

  it('Meta\'s errors: definite; rate limits retryable; 401 / 190 → token_invalid; 131031 → account_locked; 5xx on a write in doubt', async () => {
    const cases: [Response, Partial<{ definite: boolean; retryable: boolean; pause: string | null; code: number | null }>][] = [
      [graphErr(400, 100), { definite: true, retryable: false, pause: null, code: 100 }],
      [graphErr(400, 131056), { definite: true, retryable: true, pause: null }],
      [graphErr(400, 130429), { definite: true, retryable: true }],
      [graphErr(401, 190, { error_subcode: 463 }), { definite: true, pause: 'token_invalid' }],
      [graphErr(400, 190), { pause: 'token_invalid' }],
      [graphErr(400, 131031), { pause: 'account_locked' }],
      [graphErr(500, 131000), { definite: false, code: 131000 }],
      [new Response('<html>bad gateway</html>', { status: 502 }), { definite: false, pause: null }],
      [new Response('nope', { status: 403 }), { definite: true }],
    ];
    for (const [res, want] of cases) {
      const { g } = client(() => res.clone());
      const r = await g.call('POST', '1/messages', { auth: { token: TOKEN }, json: {}, write: true });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatchObject(want);
    }
    // a 5xx on a READ is simply failed (definite for the caller)
    const { g } = client(() => graphErr(500, 1));
    const r = await g.call('GET', '1', { auth: { token: TOKEN } });
    expect(!r.ok && r.error.definite).toBe(true);
  });

  it('transport: refused before Meta (definite, retryable) vs a reset / timeout / unreadable 200 on a write (in doubt)', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const reset = Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET', message: 'other side closed' } });
    const redirect = Object.assign(new TypeError('fetch failed'), { cause: { message: 'unexpected redirect' } });
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const write = async (f: () => Response | Promise<Response>) => {
      const { g } = client(f);
      const r = await g.call('POST', '1/messages', { auth: { token: TOKEN }, json: {}, write: true });
      return r.ok ? null : r.error;
    };
    expect(await write(thrower(refused))).toMatchObject({ kind: 'transport', transport: 'refused', definite: true, retryable: true });
    expect(await write(thrower(reset))).toMatchObject({ transport: 'network', definite: false });
    expect(await write(thrower(redirect))).toMatchObject({ transport: 'redirect', definite: true });
    expect(await write(thrower(timeout))).toMatchObject({ transport: 'timeout', definite: false });
    expect(await write(() => new Response('not json', { status: 200 }))).toMatchObject({ transport: 'json', definite: false });
    // the same on a read is definite
    const { g } = client(thrower(reset));
    const r = await g.call('GET', '1', { auth: { token: TOKEN } });
    expect(!r.ok && r.error.definite).toBe(true);
  });

  it('an error never carries the token, the App Secret or the URL; the client never prints them', async () => {
    const { g } = client(() => json(400, { error: { message: `Invalid token ${TOKEN} for app 1|${SECRET}`, code: 190, error_user_msg: `see ${TOKEN}` } }));
    const r = await g.call('GET', 'debug_token', { auth: { token: TOKEN, app: { appId: '1', appSecret: SECRET } }, query: { input_token: TOKEN } });
    const text = JSON.stringify(r);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('graph.example.test');
    expect(text).not.toContain('access_token');
    expect(JSON.stringify(g)).not.toContain(TOKEN);
    expect(scrubGraphText('a EAAabcdefghijk123 b')).toBe('a *** b');
    expect(scrubGraphText(`x ${SECRET} y`, [SECRET])).toBe('x *** y');
    expect(pauseOf(401, null)).toBe('token_invalid');
    expect(pauseOf(400, 131031)).toBe('account_locked');
    expect(pauseOf(400, 100)).toBeNull();
  });

  it('the base URL and version come from env only (WA_GRAPH_URL / WA_GRAPH_VERSION); a path never climbs out', async () => {
    const g = new WaGraphClient();
    expect(g.origin).toBe(new URL(process.env['WA_GRAPH_URL'] ?? 'https://graph.facebook.com').origin);
    await expect(client(() => json(200, {})).g.call('GET', '../evil', { auth: {} })).rejects.toThrow('bad path');
    await expect(client(() => json(200, {})).g.call('GET', 'https://evil.example/x', { auth: {} })).rejects.toThrow('bad path');
  });
});

describe('media: the URL allow-list and the sniffing', () => {
  it('the token goes only to the Graph origin or a Meta media host over https', async () => {
    const origin = 'https://graph.example.test';
    expect(isMetaMediaUrl('https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', origin)).toBe(true);
    expect(isMetaMediaUrl('https://scontent.xx.fbcdn.net/v/t1/abc', origin)).toBe(true);
    expect(isMetaMediaUrl(`${origin}/__media/1`, origin)).toBe(true);
    for (const bad of ['http://lookaside.fbsbx.com/x', 'https://evil.example/x', 'https://lookaside.fbsbx.com.evil.example/x', 'https://user:pw@lookaside.fbsbx.com/x',
      'https://lookaside.fbsbx.com:8443/x', 'file:///etc/passwd', 'http://169.254.169.254/latest', 'not a url']) {
      expect(isMetaMediaUrl(bad, origin), bad).toBe(false);
    }
    let called = 0;
    const { g } = client(() => {
      called++;
      return new Response('x');
    });
    expect(await g.download('https://evil.example/x', TOKEN, 100)).toMatchObject({ ok: false });
    expect(called).toBe(0);
  });

  it('the type comes from the bytes (the allow-list); the declared type only picks an office flavour / plain text', () => {
    const b = (...x: (number | string)[]) => Buffer.concat(x.map((v) => (typeof v === 'string' ? Buffer.from(v, 'latin1') : Buffer.from([v]))));
    expect(sniffMedia(b(0xff, 0xd8, 0xff, 0xe0), 'application/pdf')).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(sniffMedia(b(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toEqual({ mime: 'image/png', ext: 'png' });
    expect(sniffMedia(b('RIFF', 0, 0, 0, 0, 'WEBP'))?.mime).toBe('image/webp');
    expect(sniffMedia(b('%PDF-1.7'))?.mime).toBe('application/pdf');
    expect(sniffMedia(b('OggS', 0))?.mime).toBe('audio/ogg');
    expect(sniffMedia(b('ID3', 3))?.mime).toBe('audio/mpeg');
    expect(sniffMedia(b(0, 0, 0, 0x18, 'ftypmp42'))?.mime).toBe('video/mp4');
    expect(sniffMedia(b(0, 0, 0, 0x18, 'ftyp3gp5'))?.mime).toBe('video/3gpp');
    expect(sniffMedia(b(0, 0, 0, 0x18, 'ftypM4A '))?.mime).toBe('audio/mp4');
    // O6: a ZIP is a docx / xlsx / pptx only with [Content_Types].xml and the flavour's folder (the premise «a ZIP named
    // .docx is a docx» was the hole: an archive or an APK renamed .docx went through as a Word document)
    const ooxml = (dir: string) => b('PK', 3, 4, 20, 0, '[Content_Types].xml', 'PK', 3, 4, `${dir}document.xml`, 'PK', 1, 2, '[Content_Types].xml');
    expect(sniffMedia(ooxml('word/'), null, 'a.docx')?.ext).toBe('docx');
    expect(sniffMedia(ooxml('xl/'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x')?.ext).toBe('xlsx');
    expect(sniffMedia(ooxml('ppt/'), null, 'عرض.PPTX')?.ext).toBe('pptx');
    expect(sniffMedia(b('PK', 3, 4, 'x'), null, 'a.docx')).toBeNull();
    expect(sniffMedia(b('PK', 3, 4, 20, 0, 'AndroidManifest.xml classes.dex'), null, 'invoice.docx')).toBeNull();
    expect(sniffMedia(ooxml('xl/'), null, 'a.docx'), 'a workbook named .docx').toBeNull();
    expect(sniffMedia(ooxml('word/'), 'application/zip', 'a.zip')).toBeNull();
    expect(sniffMedia(b('PK', 3, 4, 'x'), 'application/zip', 'a.zip')).toBeNull();
    // O6: a HEIC / AVIF photo (ISO-BMFF with a still-image brand) is no video — refused; real video brands stay
    for (const brand of ['heic', 'heix', 'mif1', 'avif', 'avis', 'msf1']) expect(sniffMedia(b(0, 0, 0, 0x18, `ftyp${brand}`), 'video/mp4'), brand).toBeNull();
    for (const brand of ['isom', 'mp41', 'avc1', 'qt  ']) expect(sniffMedia(b(0, 0, 0, 0x18, `ftyp${brand}`))?.mime, brand).toBe('video/mp4');
    expect(sniffMedia(b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), 'application/vnd.ms-excel')?.ext).toBe('xls');
    expect(sniffMedia(Buffer.from('ملاحظات الواجب\n'), 'text/plain')?.mime).toBe('text/plain');
    expect(sniffMedia(b('MZ', 0x90, 0), 'application/pdf')).toBeNull();
    expect(sniffMedia(b('<svg onload=alert(1)>'), 'image/svg+xml')).toBeNull();
    expect(sniffMedia(b('<html>'), 'text/html')).toBeNull();
    expect(sniffMedia(b('text', 0, 'with nul'), 'text/plain')).toBeNull();
  });

  it('the download retry schedule ends with Meta\'s 30 days', () => {
    const created = new Date();
    expect([1, 2, 3, 4, 5].map((n) => mediaRetryDelaySec(n, created))).toEqual([60, 300, 1800, 7200, 21600]);
    expect(mediaRetryDelaySec(3, new Date(Date.now() - WA_LIMITS.mediaRetryDays * 86_400_000))).toBeNull();
  });
});

describe('the webhook: signature, route filter, inbound shapes', () => {
  const route = { wabaId: '111', phoneNumberId: '222' };
  const body = (o: { waba?: string; phone?: string; ts?: number; field?: string; value?: Record<string, unknown> } = {}) => ({
    object: 'whatsapp_business_account',
    entry: [{ id: o.waba ?? '111', changes: [{ field: o.field ?? 'messages', value: o.value ?? { metadata: { phone_number_id: o.phone ?? '222' }, messages: [{ id: 'm', timestamp: String(o.ts ?? Math.floor(Date.now() / 1000)) }] } }] }],
  });

  it('the HMAC over the exact bytes, constant time; a missing / malformed / other-secret signature fails', () => {
    const raw = Buffer.from(JSON.stringify(body()));
    expect(verifyMetaSignature(metaSignature(SECRET, raw), raw, SECRET)).toBe(true);
    expect(verifyMetaSignature(metaSignature(SECRET, raw).toUpperCase().replace('SHA256', 'sha256'), raw, SECRET)).toBe(true);
    expect(verifyMetaSignature(metaSignature('d'.repeat(32), raw), raw, SECRET)).toBe(false);
    expect(verifyMetaSignature(metaSignature(SECRET, Buffer.concat([raw, Buffer.from(' ')])), raw, SECRET)).toBe(false);
    expect(verifyMetaSignature(undefined, raw, SECRET)).toBe(false);
    expect(verifyMetaSignature('sha1=abc', raw, SECRET)).toBe(false);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('keeps only the route\'s WABA / phone and fresh messages; template and account updates are the WABA\'s', () => {
    expect(filterForRoute(body(), route)).not.toBeNull();
    expect(filterForRoute(body({ waba: '999' }), route)).toBeNull();
    expect(filterForRoute(body({ phone: '999' }), route)).toBeNull();
    expect(filterForRoute(body({ ts: Math.floor(Date.now() / 1000) - 8 * 86_400 }), route)).toBeNull();
    expect(filterForRoute(body({ field: 'message_template_status_update', value: { event: 'APPROVED' } }), route)).not.toBeNull();
    expect(filterForRoute(body({ field: 'messages', value: { messages: [{ id: 'x' }] } }), route)).toBeNull();
    expect(filterForRoute({ object: 'page', entry: [] }, route)).toBeNull();
    expect(filterForRoute('nope', route)).toBeNull();
    expect(filterForRoute(body(), { wabaId: null, phoneNumberId: null })).toBeNull();
  });

  it('inbound shapes and the opt-out keywords', () => {
    expect(inboundShape({ type: 'text', raw: { text: { body: 'نعم' } } })).toMatchObject({ kind: 'text', body: 'نعم', media: null });
    expect(inboundShape({ type: 'image', raw: { image: { id: '9', mime_type: 'image/jpeg', caption: 'c' } } })).toMatchObject({ kind: 'image', body: 'c', media: { id: '9' } });
    expect(inboundShape({ type: 'interactive', raw: { interactive: { type: 'button_reply', button_reply: { id: 'b1', title: 'موافق' } } } })).toMatchObject({ kind: 'text', body: 'موافق' });
    expect(inboundShape({ type: 'order', raw: {} })).toMatchObject({ kind: 'unsupported', extra: { type: 'order' } });
    expect(['إيقاف', ' STOP ', 'stop'].every(isOptOutKeyword)).toBe(true);
    expect(['إيقاف الرسائل', 'لا', ''].some(isOptOutKeyword)).toBe(false);
    // R5 Q3: every alef / hamza form, tashkeel, tatweel, invisible marks, any case of STOP, trimmed
    const spellings = ['ايقاف', 'أيقاف', 'إيقاف', 'آيقاف', 'إيقَاف', 'إيقــاف', '\u200fإيقاف\u200f', ' ايقاف\n', 'ايقاف\u00a0', 'ا\u06CCقاف',
      'stop', 'Stop', 'sToP', '  STOP\t', 'ＳＴＯＰ'];
    expect(spellings.filter((x) => !isOptOutKeyword(x))).toEqual([]);
    expect(['ايقاف ارجوكم', 'إيقاف!', 'STOPPED', 'st op', 'وقف', 'ايقاف ايقاف'].filter(isOptOutKeyword)).toEqual([]);
    expect(templateKindOf('ecms_absence_v1')).toBe('absence');
    expect(templateKindOf('ecms_result_student_v2')).toBe('result_student');
    expect(templateKindOf('hello_world')).toBeNull();
  });
});

describe('outbox and settings rules', () => {
  it('backoff, pair spacing (6 s), the read_only widen rule', () => {
    expect([1, 2, 3, 4].map(outboxBackoffSec)).toEqual([30, 120, 600, 600]);
    expect(pairWaitSec(-1, '+20100')).toBe(0);
    const cur = { enabled: true, otpEnabled: false, autoAbsence: true, autoAbsenceDelayMin: 15, autoResults: false, autoResultsDelayMin: 30, autoExams: false, autoToStudents: false, chatEnabled: false, readReceipts: false, dailyCap: 500 };
    expect(waSettingsWiden(cur, { ...cur, enabled: false, autoAbsence: false, dailyCap: 100 })).toBe(false);
    expect(waSettingsWiden(cur, { ...cur, chatEnabled: true })).toBe(true);
    expect(waSettingsWiden(cur, { ...cur, dailyCap: 501 })).toBe(true);
    expect(waSettingsWiden(cur, { ...cur, autoResultsDelayMin: 10 })).toBe(true);
  });
});
