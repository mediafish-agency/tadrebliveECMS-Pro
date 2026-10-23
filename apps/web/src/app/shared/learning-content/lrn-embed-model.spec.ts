/**
 * The facade's rules (lrn-embed-model.ts) and the component's static frame attributes (lrn-embed.ts): every frame the
 * component can open carries exactly the step-0 sandbox / allow / referrer of @ecms/shared learning/embed.ts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  LRN_EMBED_ALLOW, LRN_EMBED_PROVIDERS, LRN_EMBED_REFERRER_POLICY, LRN_EMBED_SANDBOX_BASE, lrnEmbedSandbox, parseLrnEmbed, youtubeLrnEmbed, type LrnEmbed,
} from '@ecms/shared';
import { LRN_EMBED_SOURCE_TID, LRN_EMBED_TEXT, embedBox, embedFrameFor, embedFrameable, embedHost, embedPlatform, embedPlayText, frameAttributes, youtubeWidgetInfo } from './lrn-embed-model';

const parse = (s: string): LrnEmbed => {
  const r = parseLrnEmbed(s);
  if (!r.ok) throw new Error(`${s}: ${r.error}`);
  return r.embed;
};
const HOST = 'demo.ecms.tadreb.live';

describe('the embed facade', () => {
  it('the frame carries the shared sandbox / allow / referrer, set before its address; only the sandbox tokens the browser knows', () => {
    const vimeo = embedFrameFor(parse('https://vimeo.com/123456789'), { host: HOST })!;
    expect(frameAttributes(vimeo, 'درس')).toEqual({
      sandbox: lrnEmbedSandbox('vimeo'), allow: LRN_EMBED_ALLOW, referrerpolicy: LRN_EMBED_REFERRER_POLICY, allowfullscreen: '', title: 'درس',
    });
    const generic = embedFrameFor(parse('https://videos.example.org/v/42'), { host: HOST })!;
    expect(frameAttributes(generic, 't').sandbox).toBe(LRN_EMBED_SANDBOX_BASE);
    // a token the browser does not know (it would log an error) is left out there, nothing added ever
    expect(LRN_EMBED_SANDBOX_BASE).toBe('allow-scripts allow-same-origin');
    expect(frameAttributes(vimeo, 't', (k) => k !== 'allow-popups-to-escape-sandbox').sandbox).toBe('allow-scripts allow-same-origin allow-popups');
    expect(frameAttributes(vimeo, 't', () => false).sandbox).toBe('');
    // the component: the frame created in play() only, its rules (frameAttributes) before its src; no binding to them
    const src = readFileSync(fileURLToPath(new URL('./lrn-embed.ts', import.meta.url)), 'utf8');
    expect(src.match(/createElement\('iframe'\)/g)).toHaveLength(1);
    const play = src.slice(src.indexOf('protected play(): void'), src.indexOf('protected listenNow(): void'));
    expect(play).toContain("createElement('iframe')");
    expect(play.indexOf('frameAttributes(')).toBeLessThan(play.indexOf('el.src = f.src'));
    expect(src).not.toMatch(/<iframe\b/);
    expect(src).not.toMatch(/\[(?:attr\.)?(?:sandbox|allow|referrerpolicy)\]/);
  });

  it('a press builds the canonical frame: autoplay, Twitch\'s parent, YouTube\'s widget origin and resume point', () => {
    const vimeo = embedFrameFor(parse('https://vimeo.com/123456789'), { host: HOST })!;
    expect(vimeo).toEqual({ src: 'https://player.vimeo.com/video/123456789?dnt=1&autoplay=1', popups: true, sandbox: lrnEmbedSandbox('vimeo') });
    const generic = embedFrameFor(parse('https://videos.example.org/v/42'), { host: HOST })!;
    expect(generic).toEqual({ src: 'https://videos.example.org/v/42', popups: false, sandbox: LRN_EMBED_SANDBOX_BASE });
    expect(embedFrameFor(parse('https://www.twitch.tv/videos/123456789'), { host: HOST })!.src).toContain(`parent=${HOST}`);
    const yt = embedFrameFor(youtubeLrnEmbed('dQw4w9WgXcQ', 30), { host: HOST, origin: `https://${HOST}`, startAt: 95.6 })!;
    const u = new URL(yt.src);
    expect(u.origin).toBe('https://www.youtube-nocookie.com');
    expect(u.searchParams.get('start')).toBe('95');
    expect(u.searchParams.get('enablejsapi')).toBe('1');
    expect(u.searchParams.get('origin')).toBe(`https://${HOST}`);
    // the embed's own start when the learner has no position yet
    expect(new URL(embedFrameFor(youtubeLrnEmbed('dQw4w9WgXcQ', 30), { host: HOST, startAt: 0 })!.src).searchParams.get('start')).toBe('30');
    // no origin: no widget protocol
    expect(new URL(embedFrameFor(youtubeLrnEmbed('dQw4w9WgXcQ'), { host: HOST })!.src).searchParams.get('enablejsapi')).toBeNull();
  });

  it('never frames a stored embed that is not canonical, nor this page\'s own host', () => {
    const v = parse('https://vimeo.com/123456789');
    expect(embedFrameable(v, HOST)).toBe(true);
    for (const bad of [
      { ...v, src: 'javascript:alert(1)' }, { ...v, src: 'http://player.vimeo.com/video/123456789?dnt=1' }, { ...v, provider: 'generic' as const },
      { ...v, src: `${v.src}&x=1` }, { ...v, v: 2 }, null, undefined,
    ]) {
      expect(embedFrameable(bad as LrnEmbed, HOST)).toBe(false);
      expect(embedFrameFor(bad as LrnEmbed, { host: HOST })).toBeNull();
    }
    const self = parse(`https://${HOST}/page`);
    expect(embedFrameable(self, HOST)).toBe(false);
    expect(embedFrameable(parse('https://x.example.com/v'), 'example.com')).toBe(false);
  });

  it('the facade names the platform and the host, and is shaped by the embed', () => {
    const v = parse('https://vimeo.com/123456789');
    expect(embedPlatform(v)).toEqual({ ar: 'Vimeo', en: 'Vimeo' });
    expect(embedHost(v)).toBe('player.vimeo.com');
    expect(embedPlayText(v).ar).toBe('تشغيل الفيديو');
    expect(embedPlayText(parse('https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk')).ar).toBe('تشغيل المقطع الصوتي');
    expect(embedPlayText(parse('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit')).ar).toBe('عرض الشرائح');
    expect(embedPlatform(parse('https://videos.example.org/v/42')).ar).toBe('موقع آخر');
    expect(embedBox(v)).toEqual({ ratio: '16 / 9', height: null });
    expect(embedBox(parse('https://www.tiktok.com/@a/video/7234567890123456789'))).toEqual({ ratio: '9 / 16', height: null });
    expect(embedBox(parse('https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk'))).toEqual({ ratio: null, height: 152 });
    expect(embedBox(parse('https://soundcloud.com/artist/track'))).toEqual({ ratio: null, height: 166 });
    // every provider has a name
    for (const p of LRN_EMBED_PROVIDERS) expect(embedPlatform({ v: 1, provider: p, src: 'https://x.example', title: null, aspect: '16:9' }).en).toBeTruthy();
  });

  it('reads YouTube\'s widget messages', () => {
    expect(youtubeWidgetInfo('{"event":"onStateChange","info":1}')).toEqual({ state: 1 });
    expect(youtubeWidgetInfo({ event: 'infoDelivery', info: { currentTime: 12.5, playerState: 2, duration: 300 } })).toEqual({ time: 12.5, state: 2, duration: 300 });
    expect(youtubeWidgetInfo('not json')).toBeNull();
    expect(youtubeWidgetInfo({ event: 'other' })).toBeNull();
  });
});

describe('security review #12: the line under a pressed frame', () => {
  it('«يُعرض من:» and, for another website, a warning in Egyptian MSA (رقم المحمول) and English; a fixed test id', () => {
    expect(LRN_EMBED_TEXT.from).toEqual({ ar: 'يُعرض من:', en: 'Shown from:' });
    expect(LRN_EMBED_TEXT.external.ar).toContain('رقم المحمول');
    expect(LRN_EMBED_TEXT.external.en).toContain('phone number');
    expect(LRN_EMBED_SOURCE_TID).toBe('lrn-embed-source');
  });
});
