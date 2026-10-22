/**
 * «التعلّم» Phase 9b step 0 (p9b-0; docs/CONTRACTS.md «Phase 9b — step 0»): lessons from any video platform (the
 * parser, its canonical fixed point, the refusals, the frame's press-time address and sandbox), the P3 question types
 * (keys, responses, scoring), the opt-in P2 / P3 document nodes (P1's schema unchanged), the diagram spec, the notice v2
 * drafts (v1 still in force), the L-M / L-DRM seams, the leak walker's P3 keys, the P1 lists the API still accepts.
 */
import { describe, expect, it } from 'vitest';
import {
  ALL_QUESTION_TYPES, LEARNING_ERRORS, LEARNING_PRIVACY_NOTICE, LEARNING_PRIVACY_NOTICE_V1, LEARNING_PRIVACY_NOTICE_V2, LEARNING_PROCESSOR_NOTICE,
  LEARNING_PROCESSOR_NOTICE_V1, LEARNING_PROCESSOR_NOTICE_V2, LRN_ALL_LESSON_KINDS, LRN_EMBED_ALLOW, LRN_EMBED_ERRORS, LRN_EMBED_ERROR_LABELS,
  LRN_EMBED_PROVIDERS, LRN_EMBED_PROVIDER_INFO, LRN_EMBED_SANDBOX_BASE, LRN_LESSON_KINDS, QUESTION_TYPES, QUESTION_TYPE_LABELS, appOnlyAllowed,
  LRN_DIAGRAM_LIMITS, checkLrnDiagram, checkLrnDoc, docText, forbiddenLearnKeys, jsonbTextBytes, isCanonicalLrnEmbed, lrnDocBlanks, lrnDocDiagrams, lrnDocMediaIds, lrnEmbedFrameSrc,
  lrnEmbedHost, lrnEmbedSandbox, lrnEssayDocOk, normalizeAnswerText, parseAnswerNumber, parseDrmSystems, parseLrnEmbed, questionAnswerSchemaFor,
  questionResponseSchemaFor, scoreResponse, semverAtLeast, youtubeLrnEmbed, type LrnDoc, type LrnEmbedProvider,
} from '../src/index.js';

const ok = (input: string, opts?: Parameters<typeof parseLrnEmbed>[1]) => {
  const r = parseLrnEmbed(input, opts);
  if (!r.ok) throw new Error(`${input} → ${r.error}`);
  return r;
};
const err = (input: string, opts?: Parameters<typeof parseLrnEmbed>[1]) => {
  const r = parseLrnEmbed(input, opts);
  return r.ok ? `ok:${r.embed.src}` : r.error;
};

describe('lessons from other platforms: parseLrnEmbed', () => {
  const cases: [string, LrnEmbedProvider, string][] = [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?t=1m30s', 'youtube', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90'],
    ['youtube.com/shorts/dQw4w9WgXcQ', 'youtube', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
    ['http://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&t=45', 'youtube', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=45'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'youtube', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
    ['https://vimeo.com/76979871', 'vimeo', 'https://player.vimeo.com/video/76979871?dnt=1'],
    ['https://vimeo.com/76979871/abc123def0', 'vimeo', 'https://player.vimeo.com/video/76979871?h=abc123def0&dnt=1'],
    ['https://vimeo.com/channels/staffpicks/76979871#t=30s', 'vimeo', 'https://player.vimeo.com/video/76979871?dnt=1#t=30s'],
    ['https://vimeo.com/showcase/1234567/video/76979871', 'vimeo', 'https://player.vimeo.com/video/76979871?dnt=1'],
    ['https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing', 'gdrive', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/preview'],
    ['https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'gdrive', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/preview'],
    ['https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#slide=id.p', 'gslides', 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/embed?start=false&loop=false'],
    ['https://www.facebook.com/NasaPage/videos/1234567890123/', 'facebook', 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2FNasaPage%2Fvideos%2F1234567890123%2F&show_text=false'],
    ['https://www.facebook.com/watch/?v=1234567890123', 'facebook', 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D1234567890123&show_text=false'],
    ['https://fb.watch/aBcD123xY/', 'facebook', 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Ffb.watch%2FaBcD123xY%2F&show_text=false'],
    ['https://www.dailymotion.com/video/x8abcde', 'dailymotion', 'https://www.dailymotion.com/embed/video/x8abcde'],
    ['https://dai.ly/x8abcde', 'dailymotion', 'https://www.dailymotion.com/embed/video/x8abcde'],
    ['https://www.loom.com/share/0123456789abcdef0123456789abcdef', 'loom', 'https://www.loom.com/embed/0123456789abcdef0123456789abcdef'],
    ['https://home.wistia.com/medias/abc123defg', 'wistia', 'https://fast.wistia.net/embed/iframe/abc123defg'],
    ['https://iframe.mediadelivery.net/play/12345/0a1b2c3d-4e5f-6789-abcd-ef0123456789', 'bunny', 'https://iframe.mediadelivery.net/embed/12345/0a1b2c3d-4e5f-6789-abcd-ef0123456789'],
    ['https://customer-abc123xyz.cloudflarestream.com/0123456789abcdef0123456789abcdef/iframe', 'cloudflare', 'https://customer-abc123xyz.cloudflarestream.com/0123456789abcdef0123456789abcdef/iframe'],
    ['https://watch.cloudflarestream.com/0123456789abcdef0123456789abcdef', 'cloudflare', 'https://iframe.videodelivery.net/0123456789abcdef0123456789abcdef'],
    ['https://contoso.sharepoint.com/sites/School/_layouts/15/embed.aspx?UniqueId=0a1b2c3d-4e5f-6789-abcd-ef0123456789&embed=%7B%22ust%22%3Atrue%7D&referrer=StreamWebApp', 'microsoft',
      'https://contoso.sharepoint.com/sites/School/_layouts/15/embed.aspx?UniqueId=0a1b2c3d-4e5f-6789-abcd-ef0123456789&embed=%7B%22ust%22%3Atrue%7D&referrer=StreamWebApp'],
    ['https://onedrive.live.com/embed?cid=ABC&resid=ABC%21123&authkey=%21XYZ', 'microsoft', 'https://onedrive.live.com/embed?cid=ABC&resid=ABC%21123&authkey=%21XYZ'],
    ['https://www.tiktok.com/@teacher/video/7234567890123456789', 'tiktok', 'https://www.tiktok.com/player/v1/7234567890123456789'],
    ['https://www.twitch.tv/videos/1234567890', 'twitch', 'https://player.twitch.tv/?video=v1234567890&autoplay=false'],
    ['https://clips.twitch.tv/FunnyClipSlug-abc', 'twitch', 'https://clips.twitch.tv/embed?clip=FunnyClipSlug-abc'],
    ['https://streamable.com/abc12', 'streamable', 'https://streamable.com/e/abc12'],
    ['https://archive.org/details/lecture-physics_01', 'archive', 'https://archive.org/embed/lecture-physics_01'],
    ['https://soundcloud.com/teacher/lesson-1', 'soundcloud', 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fteacher%2Flesson-1&visual=false&show_comments=false'],
    ['https://open.spotify.com/intl-ar/episode/0123456789abcdefABCDEF', 'spotify', 'https://open.spotify.com/embed/episode/0123456789abcdefABCDEF'],
    ['https://www.geogebra.org/material/iframe/id/abcd1234', 'generic', 'https://www.geogebra.org/material/iframe/id/abcd1234'],
    ['https://phet.colorado.edu/sims/html/ohms-law/latest/ohms-law_ar_SA.html', 'generic', 'https://phet.colorado.edu/sims/html/ohms-law/latest/ohms-law_ar_SA.html'],
  ];
  it.each(cases)('%s → %s', (input, provider, src) => {
    const r = ok(input);
    expect(r.embed).toMatchObject({ v: 1, provider, src });
    // the canonical form is a fixed point, and canonical
    expect(ok(r.embed.src).embed).toEqual({ ...r.embed, title: null });
    expect(isCanonicalLrnEmbed(r.embed)).toBe(true);
    expect(r.embed.src.startsWith('https://')).toBe(true);
    expect(!!r.youtubeId).toBe(provider === 'youtube');
  });

  it('every provider has a case; YouTube videos carry their id (the API stores kind youtube)', () => {
    const covered = new Set(cases.map((c) => c[1]));
    for (const p of LRN_EMBED_PROVIDERS) expect(covered.has(p), p).toBe(true);
    expect(ok('https://youtu.be/dQw4w9WgXcQ').youtubeId).toBe('dQw4w9WgXcQ');
    expect(youtubeLrnEmbed('dQw4w9WgXcQ', 90)).toEqual(ok('https://youtu.be/dQw4w9WgXcQ?t=90').embed);
  });

  it('an embed code is parsed to its iframe src (entities decoded), title and shape — nothing else of it survives', () => {
    const yt = ok('<iframe width="560" height="315" src="https://www.youtube.com/embed/dQw4w9WgXcQ?si=abc&amp;start=12" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>');
    expect(yt.embed).toEqual({ v: 1, provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=12', title: 'YouTube video player', aspect: '16:9' });
    const fb = ok(`<iframe src="https://www.facebook.com/plugins/video.php?height=314&href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D1234567890123&show_text=false&width=560&t=0" width="560" height="314" style="border:none;overflow:hidden" scrolling="no" frameborder="0" allowfullscreen="true" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"></iframe>`);
    expect(fb.embed.provider).toBe('facebook');
    expect(fb.embed.src).toBe('https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D1234567890123&show_text=false');
    const vimeo = ok(`<div style="padding:56.25% 0 0 0;position:relative;"><iframe src='//player.vimeo.com/video/76979871?h=8272103f6e&badge=0' frameborder=0 style="position:absolute" title='الدرس الأول'></iframe></div><script src="https://player.vimeo.com/api/player.js"></script>`);
    expect(vimeo.embed).toMatchObject({ provider: 'vimeo', src: 'https://player.vimeo.com/video/76979871?h=8272103f6e&dnt=1', title: 'الدرس الأول' });
    const tiktok = ok('<blockquote class="tiktok-embed" cite="https://www.tiktok.com/@t/video/7234567890123456789" data-video-id="7234567890123456789" style="max-width: 605px"><section></section></blockquote> <script async src="https://www.tiktok.com/embed.js"></script>');
    expect(tiktok.embed).toMatchObject({ provider: 'tiktok', src: 'https://www.tiktok.com/player/v1/7234567890123456789', aspect: '9:16' });
    const sq = ok('<iframe src="https://h5p.example.org/h5p/embed/12" width="400" height="400"></iframe>');
    expect(sq.embed).toMatchObject({ provider: 'generic', aspect: '1:1' });
    // the teacher's own title and shape win
    expect(ok('https://vimeo.com/76979871', { title: '  شرح   الدرس ', aspect: '4:3' }).embed).toMatchObject({ title: 'شرح الدرس', aspect: '4:3' });
    expect(ok('https://soundcloud.com/teacher/lesson-1', { aspect: '16:9' }).embed.aspect).toBe('audio');
  });

  it('refuses what is not a safe https embed', () => {
    expect(err('')).toBe('empty');
    expect(err('x'.repeat(4001))).toBe('too_long');
    expect(err('javascript:alert(1)')).toBe('bad_scheme');
    expect(err('JaVaScRiPt:alert(1)')).toBe('bad_scheme');
    expect(err('java\nscript:alert(1)')).toBe('bad_scheme'); // the URL parser drops the newline: still refused
    expect(err('data:text/html,<script>alert(1)</script>')).toBe('no_frame');
    expect(err('data:text/html;base64,PHNjcmlwdD4=')).toBe('bad_scheme');
    expect(err('<iframe src="&#106;avascript:alert(1)"></iframe>')).toBe('bad_scheme');
    expect(err('<iframe src="java&#x0A;script:alert(1)"></iframe>')).toBe('bad_scheme');
    expect(err('<iframe src="data:text/html,x"></iframe>')).toBe('bad_scheme');
    expect(err('blob:https://evil-site.com/123')).toBe('bad_scheme');
    expect(err('file:///etc/passwd')).toBe('bad_scheme');
    expect(err('http://evil-site.com/player')).toBe('not_https');
    expect(err('https://user:pw@evil-site.com/x')).toBe('credentials');
    expect(err('https://127.0.0.1/x')).toBe('blocked_host');
    expect(err('https://2130706433/x')).toBe('blocked_host');
    expect(err('https://[::1]/x')).toBe('blocked_host');
    expect(err('https://localhost/x')).toBe('blocked_host');
    expect(err('https://intranet/x')).toBe('blocked_host');
    expect(err('https://printer.local/x')).toBe('blocked_host');
    expect(err('https://x.example.com./x')).toBe('blocked_host');
    expect(err('https://evil-site.com:8443/x')).toBe('bad_port');
    expect(err('<p>no frame here</p>')).toBe('no_frame');
    expect(err('<iframe width="560"></iframe>')).toBe('no_frame');
    // the platform's own hosts (the API passes ECMS_DOMAIN and the center's domains)
    const blockedHosts = ['ecms.tadreb.live', 'center-academy.com'];
    expect(err('https://demo.ecms.tadreb.live/portal', { blockedHosts })).toBe('blocked_host');
    expect(err('https://ECMS.TADREB.LIVE/x', { blockedHosts })).toBe('blocked_host');
    expect(err('https://www.center-academy.com/learn', { blockedHosts })).toBe('blocked_host');
    expect(err('https://notecms.tadreb.live.evil-site.com/x', { blockedHosts })).toMatch(/^ok:/);
    // a known platform's page that is not one video
    expect(err('https://www.youtube.com/playlist?list=PLabc')).toBe('unsupported');
    expect(err('https://www.youtube.com/@channel')).toBe('unsupported');
    expect(err('https://www.youtube.com/embed/videoseries?list=PLabc')).toBe('unsupported');
    expect(err('https://vimeo.com/user12345')).toBe('unsupported');
    expect(err('https://vimeo.com/showcase/1234567')).toBe('unsupported');
    expect(err('https://contoso.sharepoint.com/:v:/s/School/EaBcDeF?e=xyz')).toBe('needs_embed_code');
    expect(err('https://1drv.ms/v/s!AbCdEf')).toBe('needs_embed_code');
    expect(err('https://vm.tiktok.com/ZSabc123/')).toBe('needs_full_link');
    // look-alike hosts are generic, never the platform
    expect(ok('https://youtube.com.evil-site.com/watch?v=dQw4w9WgXcQ').embed.provider).toBe('generic');
    expect(ok('https://evilyoutube.com/watch?v=dQw4w9WgXcQ').embed.provider).toBe('generic');
    for (const e of LRN_EMBED_ERRORS) expect(LRN_EMBED_ERROR_LABELS[e].ar.length, e).toBeGreaterThan(5);
    expect(LEARNING_ERRORS.learn_embed_invalid.status).toBe(422);
    expect(LEARNING_ERRORS.learn_embed_notice_required.status).toBe(409);
  });

  it('a stored embed is canonical only as the parser makes it; the frame is built at the press', () => {
    const v = ok('https://vimeo.com/76979871').embed;
    expect(isCanonicalLrnEmbed({ ...v, src: 'https://player.vimeo.com/video/76979871' })).toBe(false);
    expect(isCanonicalLrnEmbed({ ...v, provider: 'generic' })).toBe(false);
    expect(isCanonicalLrnEmbed({ ...v, src: 'javascript:alert(1)' })).toBe(false);
    expect(isCanonicalLrnEmbed({ ...v, aspect: '2:1' })).toBe(false);
    expect(isCanonicalLrnEmbed({ ...v, v: 2 })).toBe(false);
    expect(isCanonicalLrnEmbed(v, { blockedHosts: ['vimeo.com'] })).toBe(false);
    expect(lrnEmbedFrameSrc(v, { host: 'demo.ecms.tadreb.live' })).toBe('https://player.vimeo.com/video/76979871?dnt=1&autoplay=1');
    expect(lrnEmbedFrameSrc(v, { host: 'x', autoplay: false })).toBe('https://player.vimeo.com/video/76979871?dnt=1');
    const tw = ok('https://www.twitch.tv/videos/1234567890').embed;
    expect(lrnEmbedFrameSrc(tw, { host: 'demo.ecms.tadreb.live' })).toBe('https://player.twitch.tv/?video=v1234567890&autoplay=true&parent=demo.ecms.tadreb.live');
    const yt = ok('https://youtu.be/dQw4w9WgXcQ?t=90').embed;
    expect(lrnEmbedFrameSrc(yt, { host: 'demo.ecms.tadreb.live', origin: 'https://demo.ecms.tadreb.live' }))
      .toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90&autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=https%3A%2F%2Fdemo.ecms.tadreb.live');
    expect(lrnEmbedFrameSrc({ ...v, src: 'http://x.example/' }, { host: 'h' })).toBeNull();
    expect(lrnEmbedHost(v)).toBe('player.vimeo.com');
    expect(lrnEmbedHost(yt)).toBe('youtube-nocookie.com');
    // the sandbox: never forms, top navigation, modals or downloads; popups (escaping) only for a known platform
    expect(lrnEmbedSandbox('generic')).toBe(LRN_EMBED_SANDBOX_BASE);
    expect(lrnEmbedSandbox('youtube')).toBe(`${LRN_EMBED_SANDBOX_BASE} allow-popups allow-popups-to-escape-sandbox`);
    for (const p of LRN_EMBED_PROVIDERS) expect(lrnEmbedSandbox(p)).not.toMatch(/allow-(forms|top-navigation|modals|downloads|pointer-lock|storage-access)/);
    expect(LRN_EMBED_ALLOW).toBe('autoplay; fullscreen; picture-in-picture; encrypted-media');
    expect(LRN_EMBED_PROVIDER_INFO.generic.autoplay).toBeNull();
  });
});

describe('P3 question types: keys, responses, scoring', () => {
  const all = { mode: 'all_or_nothing' as const };
  const prop = { mode: 'proportional' as const };
  it('the lists: the API accepts P1 until L-T; the database every type', () => {
    expect([...QUESTION_TYPES]).toEqual(['mcq_single', 'mcq_multi', 'true_false']);
    expect([...ALL_QUESTION_TYPES]).toEqual(['mcq_single', 'mcq_multi', 'true_false', 'numeric', 'short_text', 'cloze', 'matching', 'ordering', 'essay']);
    for (const t of ALL_QUESTION_TYPES) expect(QUESTION_TYPE_LABELS[t].ar, t).toBeTruthy();
    expect([...LRN_LESSON_KINDS]).toEqual(['video', 'youtube', 'text', 'pdf', 'quiz']);
    expect([...LRN_ALL_LESSON_KINDS]).toEqual(['video', 'youtube', 'text', 'pdf', 'quiz', 'embed']);
  });

  it('P1 scoring is unchanged', () => {
    expect(scoreResponse('mcq_single', { correct: ['c2'] }, all, 2, { choice: 'c2' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('mcq_multi', { correct: ['c1', 'c3'] }, prop, 4, { choices: ['c1'] })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('true_false', { value: true }, all, 1, { value: true })).toEqual({ correct: true, score: 1 });
  });

  it('numeric: tolerance, Arabic digits and separators, fractions, units', () => {
    const key = { numeric: [{ value: 9.8, tolerance: 0.1, mode: 'abs' as const }], unit: null };
    expect(scoreResponse('numeric', key, all, 2, { number: '9.75' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('numeric', key, all, 2, { number: '٩٫٨' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('numeric', key, all, 2, { number: '9,8' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('numeric', key, all, 2, { number: '49/5' })).toEqual({ correct: true, score: 2 });
    expect(scoreResponse('numeric', key, all, 2, { number: '9.95' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('numeric', key, all, 2, { number: 'تسعة' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('numeric', key, all, 2, { number: '  ' })).toEqual({ correct: null, score: 0 });
    const rel = { numeric: [{ value: 3e8, tolerance: 0.01, mode: 'rel' as const }], unit: { accepted: ['m/s', 'م/ث'], required: true } };
    expect(scoreResponse('numeric', rel, all, 1, { number: '2.99e8', unit: 'M/S' })).toEqual({ correct: true, score: 1 });
    expect(scoreResponse('numeric', rel, all, 1, { number: '3×10^8', unit: 'm/s' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('numeric', rel, all, 1, { number: '300000000', unit: 'م/ث' })).toEqual({ correct: true, score: 1 });
    expect(scoreResponse('numeric', rel, all, 1, { number: '300,000,000' })).toEqual({ correct: false, score: 0 }); // the unit is required
    expect(parseAnswerNumber('−١٢٫٥')).toBe(-12.5);
    expect(parseAnswerNumber('1٬250')).toBe(1250);
    expect(parseAnswerNumber('1,250')).toBe(1.25);
    expect(parseAnswerNumber('300,000,000')).toBe(300_000_000);
    expect(parseAnswerNumber('1,2,3')).toBeNull();
    expect(parseAnswerNumber('1/0')).toBeNull();
  });

  it('short text and cloze: normalized (Arabic folding) or exact; cloze per blank', () => {
    const key = { texts: ['التمثيل الضوئي', 'Photosynthesis'], match: 'normalized' as const };
    expect(scoreResponse('short_text', key, all, 1, { text: ' التَّمثِيل  الضوئى.' })).toEqual({ correct: true, score: 1 });
    expect(scoreResponse('short_text', key, all, 1, { text: 'PHOTOSYNTHESIS' })).toEqual({ correct: true, score: 1 });
    expect(scoreResponse('short_text', { ...key, match: 'exact' }, all, 1, { text: 'photosynthesis' })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('short_text', key, all, 1, { text: '' })).toEqual({ correct: null, score: 0 });
    expect(normalizeAnswerText('أَحْمَدُ', 'normalized')).toBe('احمد');
    const cloze = { blanks: { b1: { texts: ['الأكسجين'], match: 'normalized' as const }, b2: { texts: ['H2O', 'الماء'], match: 'normalized' as const } } };
    expect(scoreResponse('cloze', cloze, prop, 4, { blanks: { b1: 'الاكسجين', b2: 'h2o' } })).toEqual({ correct: true, score: 4 });
    expect(scoreResponse('cloze', cloze, prop, 4, { blanks: { b1: 'الاكسجين', b2: 'النيتروجين' } })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('cloze', cloze, all, 4, { blanks: { b1: 'الاكسجين' } })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('cloze', cloze, prop, 4, { blanks: {} })).toEqual({ correct: null, score: 0 });
  });

  it('matching, ordering and essay', () => {
    const m = { pairs: { p1: 'c2', p2: 'c1', p3: 'c4' } };
    expect(scoreResponse('matching', m, prop, 3, { pairs: { p1: 'c2', p2: 'c1', p3: 'c4' } })).toEqual({ correct: true, score: 3 });
    expect(scoreResponse('matching', m, prop, 3, { pairs: { p1: 'c2', p2: 'c3', p3: 'c4' } })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('matching', m, all, 3, { pairs: { p1: 'c2', p2: 'c3', p3: 'c4' } })).toEqual({ correct: false, score: 0 });
    const o = { order: ['c1', 'c2', 'c3', 'c4'] };
    expect(scoreResponse('ordering', o, prop, 3, { order: ['c1', 'c2', 'c3', 'c4'] })).toEqual({ correct: true, score: 3 });
    expect(scoreResponse('ordering', o, prop, 3, { order: ['c2', 'c1', 'c3', 'c4'] })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('ordering', o, prop, 3, { order: ['c4', 'c1', 'c2', 'c3'] })).toEqual({ correct: false, score: 2 });
    expect(scoreResponse('ordering', o, all, 3, { order: ['c2', 'c1', 'c3', 'c4'] })).toEqual({ correct: false, score: 0 });
    expect(scoreResponse('essay', { manual: true, guide: null }, all, 5, { doc: { type: 'doc', schemaVersion: 1, content: [] } })).toEqual({ correct: null, score: 0, manual: true });
    // a response of another type's shape scores 0
    expect(scoreResponse('matching', m, prop, 3, { order: ['c1'] })).toEqual({ correct: false, score: 0 });
  });

  it('the per-type schemas', () => {
    expect(questionResponseSchemaFor('numeric').safeParse({ number: '1.5', unit: 'm' }).success).toBe(true);
    expect(questionResponseSchemaFor('numeric').safeParse({ value: 1.5 }).success).toBe(false);
    expect(questionResponseSchemaFor('cloze').safeParse({ blanks: { b21: 'x' } }).success).toBe(false);
    expect(questionResponseSchemaFor('matching').safeParse({ pairs: { p1: 'c11' } }).success).toBe(false);
    expect(questionResponseSchemaFor('short_text').safeParse({ text: 'x'.repeat(201) }).success).toBe(false);
    expect(questionAnswerSchemaFor('ordering').safeParse({ order: ['c1', 'c1'] }).success).toBe(false);
    expect(questionAnswerSchemaFor('matching').safeParse({ pairs: { p1: 'c1' } }).success).toBe(false);
    expect(questionAnswerSchemaFor('numeric').safeParse({ numeric: [{ value: 1, tolerance: -1, mode: 'abs' }], unit: null }).success).toBe(false);
    expect(questionAnswerSchemaFor('essay').safeParse({ manual: true, guide: null }).success).toBe(true);
  });

  it('the leak walker bans the P3 keys\' inner names before the full review', () => {
    const view = { items: [{ answer: undefined, texts: ['x'], tolerance: 1 }] };
    expect(forbiddenLearnKeys(view, 'learn')).toEqual(['items[0].answer', 'items[0].texts', 'items[0].tolerance']);
    expect(forbiddenLearnKeys({ guide: 1 }, 'result')).toEqual(['guide']);
    expect(forbiddenLearnKeys({ texts: 1, tolerance: 1, guide: 1 }, 'review')).toEqual([]);
    // LearnMe's notice {required, accepted} stays clean
    expect(forbiddenLearnKeys({ notice: { required: 1, accepted: 1 } }, 'learn')).toEqual([]);
  });

  it('security review #14c: the layout\'s names everywhere; order / pairs / blanks only as a response', () => {
    for (const phase of ['learn', 'result', 'review'] as const) {
      expect(forbiddenLearnKeys({ items: [{ qv: 7, perm: ['c2', 'c1'], promptPerm: ['p1'] }], layout: [], qvId: 1, qv_id: 2 }, phase))
        .toEqual(['items[0].qv', 'items[0].perm', 'items[0].promptPerm', 'layout', 'qvId', 'qv_id']);
      // the learner's own response (and the watermark's seed) stay clean
      expect(forbiddenLearnKeys({ items: [{ response: { order: ['c1'] } }, { response: { pairs: { p1: 'c1' } } }, { response: { blanks: { b1: 'x' } } }] }, phase)).toEqual([]);
      expect(forbiddenLearnKeys({ watermark: { lines: [], code: 'A1', seed: 42, opacity: 0.2 } }, phase)).toEqual([]);
    }
    // key data under any other name is a hit before the full review
    const leak = { items: [{ expected: { order: ['c2', 'c1'] }, hint: { pairs: { p1: 'c2' } }, blanks: { b1: { texts: ['x'] } } }] };
    for (const phase of ['learn', 'result'] as const) expect(forbiddenLearnKeys(leak, phase), phase).toEqual(['items[0].expected.order', 'items[0].hint.pairs', 'items[0].blanks', 'items[0].blanks.b1.texts']);
    expect(forbiddenLearnKeys(leak, 'review')).toEqual([]);
  });
});

describe('opt-in document nodes (P2 callout, P3 diagram / molecule / blank)', () => {
  const callout = { type: 'callout', attrs: { tone: 'tip' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نصيحة' }] }] };
  const diagram = { type: 'diagram', attrs: { diagramId: 4, version: 2, alt: 'دائرة', width: 75 } };
  const molecule = { type: 'molecule', attrs: { smiles: 'C1=CC=CC=C1', mediaId: 9, alt: 'البنزين', width: 50 } };
  const blankP = { type: 'paragraph', content: [{ type: 'text', text: 'عاصمة مصر هي ' }, { type: 'blank', attrs: { id: 'b1' } }] };
  const doc = (...content: unknown[]) => ({ type: 'doc', schemaVersion: 1, content });

  it('P1\'s schema refuses each exactly as before (a schema issue); a surface opts in', () => {
    for (const n of [callout, diagram, molecule, blankP]) {
      const r = checkLrnDoc(doc(n), 'lessonBody');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.issues[0]!.code).toBe('schema');
    }
    expect(checkLrnDoc(doc(callout), 'lessonBody', { nodes: ['callout'] }).ok).toBe(true);
    expect(checkLrnDoc(doc(diagram, molecule), 'lessonBody', { nodes: ['diagram', 'molecule'] }).ok).toBe(true);
    expect(checkLrnDoc(doc(diagram), 'lessonBody', { nodes: ['callout'] }).ok).toBe(false);
    // a callout never nests; blank only in a stem
    expect(checkLrnDoc(doc({ ...callout, content: [callout] }), 'lessonBody', { nodes: ['callout'] }).ok).toBe(false);
    expect(checkLrnDoc(doc(blankP), 'stem', { nodes: ['blank'] }).ok).toBe(true);
    expect(checkLrnDoc(doc(blankP), 'lessonBody', { nodes: ['blank'] }).ok).toBe(false);
    expect(checkLrnDoc(doc({ ...molecule, attrs: { ...molecule.attrs, smiles: '<script>' } }), 'lessonBody', { nodes: ['molecule'] }).ok).toBe(false);
    expect(checkLrnDoc(doc({ ...diagram, attrs: { ...diagram.attrs, alt: '' } }), 'lessonBody', { nodes: ['diagram'] }).ok).toBe(false);
  });

  it('the walkers and docText know them', () => {
    const d = doc(callout, diagram, molecule, blankP) as unknown as LrnDoc;
    expect(lrnDocMediaIds(d)).toEqual([9]);
    expect(lrnDocDiagrams(d)).toEqual([{ diagramId: 4, version: 2 }]);
    expect(lrnDocBlanks(d)).toEqual(['b1']);
    expect(docText(d)).toBe('نصيحة\n[دائرة]\n[البنزين]\nعاصمة مصر هي ____');
    // an essay holds only what its box writes (security review #9): never a blank, a molecule, a diagram
    expect(lrnEssayDocOk(doc(blankP) as unknown as LrnDoc)).toBe(false);
    expect(lrnEssayDocOk(doc(molecule) as unknown as LrnDoc)).toBe(false);
  });

  it('security review #9: an essay is paragraphs of plain text, hard breaks, math and chemistry — nothing else', () => {
    const p = (...content: unknown[]) => ({ type: 'paragraph', content });
    const t = (text: string, marks?: unknown[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
    const ok = (...blocks: unknown[]) => lrnEssayDocOk({ type: 'doc', schemaVersion: 1, content: blocks } as unknown as LrnDoc);
    expect(ok(p(t('المقاومة '), { type: 'inlineMath', attrs: { latex: 'R = V/I' } }, { type: 'hardBreak' }, { type: 'chem', attrs: { ce: 'H2O' } }),
      { type: 'blockMath', attrs: { latex: 'x^2' } }, { type: 'chemBlock', attrs: { ce: '2H2 + O2 -> 2H2O' } }, { type: 'paragraph' })).toBe(true);
    // a link (any https URL, clickable in the grader's view), and every other mark: the box writes none
    expect(ok(p(t('اضغط هنا', [{ type: 'link', attrs: { href: 'https://evil.example/login' } }])))).toBe(false);
    expect(ok(p(t('عريض', [{ type: 'bold' }])))).toBe(false);
    for (const block of [
      { type: 'heading', attrs: { level: 2 }, content: [t('عنوان')] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('خلية'))] }] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('بند'))] }] },
      { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('بند'))] }] },
      { type: 'blockquote', content: [p(t('اقتباس'))] },
      { type: 'horizontalRule' },
      { type: 'callout', attrs: { tone: 'note' }, content: [p(t('ملاحظة'))] },
      { type: 'image', attrs: { mediaId: 1, alt: 'صورة', width: 'auto' } },
    ]) expect(ok(p(t('نص')), block), block.type).toBe(false);
    expect(lrnEssayDocOk({ type: 'nope' } as unknown as LrnDoc)).toBe(false);
    expect(lrnEssayDocOk(null as unknown as LrnDoc)).toBe(false);
  });

  it('the diagram spec: shapes by palette names, bounded coordinates and sizes', () => {
    const spec = {
      v: 1, width: 800, height: 600, background: null,
      shapes: [
        { kind: 'arrow', from: [10, 10], to: [200, 100], color: 'red', stroke: 3 },
        { kind: 'label', at: [50, 50], text: 'القوة', color: 'ink', size: 'md', anchor: 'middle' },
        { kind: 'circuit', symbol: 'resistor', at: [300, 300], rotate: 90, color: 'ink', label: 'R1' },
        { kind: 'freehand', points: [[1, 1], [2, 3], [5, 8]], color: 'blue', stroke: 2 },
      ],
    };
    expect(checkLrnDiagram(spec).ok).toBe(true);
    expect(checkLrnDiagram({ ...spec, shapes: [{ ...spec.shapes[0], color: '#ff0000' }] }).ok).toBe(false);
    expect(checkLrnDiagram({ ...spec, shapes: [{ ...spec.shapes[0], to: [5000, 1] }] }).ok).toBe(false);
    expect(checkLrnDiagram({ ...spec, shapes: [{ ...spec.shapes[1], style: 'x' }] }).ok).toBe(false);
    expect(checkLrnDiagram({ ...spec, shapes: Array(301).fill(spec.shapes[0]) }).ok).toBe(false);
  });

  it('security review #14d: the spec\'s size counted as the database counts it (jsonb text, UTF-8)', () => {
    // jsonb writes `", "` and `": "` and numbers in plain decimals; strings in UTF-8 (Arabic: 2 bytes a letter)
    expect(jsonbTextBytes({ a: 1, b: [1, 2] })).toBe('{"a": 1, "b": [1, 2]}'.length);
    expect(jsonbTextBytes({})).toBe(2);
    expect(jsonbTextBytes([])).toBe(2);
    expect(jsonbTextBytes('قوة')).toBe(2 + 6);
    expect(jsonbTextBytes('a"b\\\n\u0001😀')).toBe('"a\\"b\\\\\\n\\u0001'.length + 4 + 1);
    expect(jsonbTextBytes([1e-7, 1.5e-7, 0.1, 4096, -0, 1e21, true, null])).toBe('[0.0000001, 0.00000015, 0.1, 4096, 0, 1000000000000000000000, true, null]'.length);
    expect(jsonbTextBytes(5e-324)).toBe(2 + 323 + 1);
    // 300 Arabic labels: under 64 KB as JSON.stringify counts (UTF-16), far over as the database counts → refused here
    const label = { kind: 'label', at: [100, 100], text: 'م'.repeat(130), color: 'ink', size: 'md', anchor: 'start' };
    const big = { v: 1, width: 800, height: 600, background: null, shapes: Array.from({ length: 300 }, () => label) };
    expect(JSON.stringify(big).length).toBeLessThan(LRN_DIAGRAM_LIMITS.specBytes);
    expect(jsonbTextBytes(big)).toBeGreaterThan(LRN_DIAGRAM_LIMITS.specBytes);
    expect(checkLrnDiagram(big)).toEqual({ ok: false, issues: [{ path: '', message: `spec over ${LRN_DIAGRAM_LIMITS.specBytes} bytes` }] });
    expect(checkLrnDiagram({ ...big, shapes: big.shapes.slice(0, 150) }).ok).toBe(true);
    // tiny coordinates written as `5e-324` by JSON are 326 characters each in jsonb
    const dots = { v: 1, width: 800, height: 600, background: null, shapes: [{ kind: 'freehand', points: Array.from({ length: 300 }, () => [5e-324, 1]), color: 'ink', stroke: 1 }] };
    expect(JSON.stringify(dots).length).toBeLessThan(5000);
    expect(checkLrnDiagram(dots).ok).toBe(false);
    // a lone surrogate (jsonb refuses it): never stored
    expect(checkLrnDiagram({ ...big, shapes: [{ ...label, text: 'a\ud800b' }] }).ok).toBe(false);
    expect(checkLrnDiagram({ ...big, shapes: [{ ...label, text: 'a😀b' }] }).ok).toBe(true);
  });
});

describe('the learning notices: v2 for other platforms, in force since the player-embeds merge', () => {
  it('v2 is in force (the player-embeds merge switched both); v1 kept', () => {
    expect(LEARNING_PRIVACY_NOTICE).toBe(LEARNING_PRIVACY_NOTICE_V2);
    expect(LEARNING_PROCESSOR_NOTICE).toBe(LEARNING_PROCESSOR_NOTICE_V2);
    expect(LEARNING_PRIVACY_NOTICE_V1.version).toBe(1);
    expect(LEARNING_PRIVACY_NOTICE_V2.version).toBe(2);
    expect(LEARNING_PROCESSOR_NOTICE_V2.version).toBe(2);
  });
  it('v2 changes only the paragraphs about YouTube, and names other platforms loaded on the press', () => {
    const diff = (a: typeof LEARNING_PRIVACY_NOTICE_V1, b: typeof LEARNING_PRIVACY_NOTICE_V1) => a.body.map((p, i) => (p.ar === b.body[i]!.ar && p.en === b.body[i]!.en ? -1 : i)).filter((i) => i >= 0);
    expect(diff(LEARNING_PRIVACY_NOTICE_V1, LEARNING_PRIVACY_NOTICE_V2)).toEqual([4]);
    expect(diff(LEARNING_PROCESSOR_NOTICE_V1, LEARNING_PROCESSOR_NOTICE_V2)).toEqual([3, 4]);
    expect(LEARNING_PRIVACY_NOTICE_V2.body.length).toBe(LEARNING_PRIVACY_NOTICE_V1.body.length);
    for (const n of [LEARNING_PRIVACY_NOTICE_V2, LEARNING_PROCESSOR_NOTICE_V2]) {
      const text = n.body.map((p) => `${p.ar} ${p.en}`).join(' ');
      expect(text).toMatch(/Vimeo/);
      expect(text).toMatch(/منصات فيديو خارجية/);
      expect(text).toMatch(/زر التشغيل/);
      expect(text).not.toMatch(/odoo/i);
    }
    // v1's YouTube paragraphs stay word for word (accepted in production by the pilot)
    expect(LEARNING_PRIVACY_NOTICE_V1.body[4]!.ar).toMatch(/^تُعرض بعض الدروس من YouTube/);
  });
});

describe('the L-M and L-DRM seams (inert)', () => {
  it('app-only: a Phase 8 mobile token of the center, a live Android / iOS device, the app new enough', () => {
    const base = { tenantId: 7, audience: 'm:p:7', device: { live: true, platform: 'android', appVersion: '1.4.0' }, minVersion: '1.3.2' };
    expect(appOnlyAllowed(base)).toBe(true);
    expect(appOnlyAllowed({ ...base, audience: 'p:7' })).toBe(false);
    expect(appOnlyAllowed({ ...base, audience: 'm:p:8' })).toBe(false);
    expect(appOnlyAllowed({ ...base, device: { ...base.device, platform: 'windows' } })).toBe(false);
    expect(appOnlyAllowed({ ...base, device: { ...base.device, live: false } })).toBe(false);
    expect(appOnlyAllowed({ ...base, minVersion: null })).toBe(false);
    expect(appOnlyAllowed({ ...base, device: { ...base.device, appVersion: '1.3.1' } })).toBe(false);
    expect(semverAtLeast('1.10.0', '1.9.9')).toBe(true);
    expect(semverAtLeast('1.0', '1.0.0')).toBe(false);
  });
  it('DRM systems: unknown names dropped, empty = off', () => {
    expect(parseDrmSystems(undefined)).toEqual([]);
    expect(parseDrmSystems('')).toEqual([]);
    expect(parseDrmSystems(' Widevine , fairplay,clearkey,widevine')).toEqual(['widevine', 'fairplay']);
  });
});
