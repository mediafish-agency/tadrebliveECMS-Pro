/**
 * Lessons from other video platforms («فيديو من منصة أخرى») — Phase 9b step 0 (`p9b-0`; the owner's decision of
 * 2026-10-22: «allow embedded videos from any platform not just youtube»; docs/CONTRACTS.md «Phase 9b — step 0»).
 * Plain TS, no DOM and no network: the API (the truth: it parses what staff paste and stores only the result), the
 * staff editor (a live preview of the same parse) and the specs share it.
 *
 * THE MODEL. A teacher pastes a share link or an embed code. `parseLrnEmbed()` turns it into an `LrnEmbed`
 * `{v, provider, src, title, aspect}`: a KNOWN platform (LRN_EMBED_PROVIDERS) becomes its canonical privacy-friendly
 * embed URL (YouTube → youtube-nocookie.com, Vimeo → player.vimeo.com with dnt=1, Google Drive → /preview, …); ANY
 * other https URL (pasted, or an embed code's iframe `src`) is `generic`. An embed code is PARSED to its iframe `src`
 * (+ its title and size): it is never stored or rendered as HTML, and nothing else of it survives (scripts, styles,
 * attributes). The canonical form is a fixed point: `parseLrnEmbed(e.src)` gives `e.src` again (a spec checks it).
 *
 * YOUTUBE stays the `youtube` lesson kind (its `youtube_id` column, its progress over the widget protocol, the site's
 * YouTube facade, the previous release on a rollback): a YouTube VIDEO parses to provider `youtube` WITH `youtubeId`,
 * and the API stores such a paste as kind `youtube` (+ `embed` for its start time and title); every other provider is
 * kind `embed`. A YouTube lesson with `embed` null (every P1 row) reads as `youtubeLrnEmbed(id)`. A YouTube playlist,
 * channel or search is refused (`unsupported`): a lesson is one video. No YouTube row is rewritten: no data moves.
 *
 * SAFEGUARDS (every surface: the portal, the staff preview, the public `/learn` previews):
 *   - https only (http is upgraded only for a known platform, whose canonical URL we build ourselves); never
 *     `javascript:`, `data:`, `blob:`, `file:`…; no credentials in the URL; no IP literal, single-label, `localhost` or
 *     reserved host; no port but 443; the platform's own hosts (the API passes `blockedHosts`: ECMS_DOMAIN and the
 *     center's own domains) never — a same-origin frame with `allow-scripts allow-same-origin` would escape its sandbox;
 *   - a press-to-load FACADE for every embed: no request to the platform (no frame, no thumbnail) before the learner
 *     presses play; the facade names the platform and the host the video comes from (lrnEmbedHost);
 *   - the frame: `sandbox` = LRN_EMBED_SANDBOX_BASE (+ popups for a known platform: lrnEmbedSandbox), `allow` =
 *     LRN_EMBED_ALLOW (autoplay is useful only because the frame exists only after the press), `referrerpolicy` =
 *     LRN_EMBED_REFERRER_POLICY (the page's origin only — YouTube refuses an embed without one, Vimeo's domain privacy
 *     needs it), `allowfullscreen`, `loading="eager"` (it is created on the press), a `title`;
 *   - only staff with `learning:teach` add or change an embed (the authoring routes' rule); publishing a NON-YouTube
 *     embed lesson needs the owner's acceptance of the learning processor addendum v2 (409 learn_embed_notice_required).
 */
import type { L } from '../i18n.js';

/**
 * The WHATWG URL parser — a global in Node 22 and in every browser. Declared here (module-local, never exported)
 * because @ecms/shared compiles with neither the DOM library nor the node types.
 */
interface WhatwgUrl {
  protocol: string; username: string; password: string; hostname: string; host: string; port: string; pathname: string;
  search: string; hash: string; href: string; readonly origin: string;
  readonly searchParams: { get(name: string): string | null; set(name: string, value: string): void; append(name: string, value: string): void };
}
declare const URL: { new (url: string, base?: string): WhatwgUrl };

export const LRN_EMBED_VERSION = 1 as const;

/** Known platforms, then `generic` (any other https embed). Labels and frame rules: LRN_EMBED_PROVIDER_INFO. */
export const LRN_EMBED_PROVIDERS = [
  'youtube', 'vimeo', 'gdrive', 'gslides', 'facebook', 'dailymotion', 'loom', 'wistia', 'bunny', 'cloudflare', 'microsoft',
  'tiktok', 'twitch', 'streamable', 'archive', 'soundcloud', 'spotify', 'generic',
] as const;
export type LrnEmbedProvider = (typeof LRN_EMBED_PROVIDERS)[number];

/** The frame's shape: `audio` = a fixed-height strip (SoundCloud 166 px, Spotify 152 px: LRN_EMBED_AUDIO_HEIGHT). */
export const LRN_EMBED_ASPECTS = ['16:9', '4:3', '1:1', '9:16', '21:9', 'audio'] as const;
export type LrnEmbedAspect = (typeof LRN_EMBED_ASPECTS)[number];
export const LRN_EMBED_AUDIO_HEIGHT: Readonly<Partial<Record<LrnEmbedProvider, number>>> = { soundcloud: 166, spotify: 152 };

/** `lrn_lessons.embed` (jsonb; tenant 0019) and every DTO's `embed`. */
export interface LrnEmbed {
  v: typeof LRN_EMBED_VERSION;
  provider: LrnEmbedProvider;
  /** the canonical https embed URL, BEFORE the press-time parameters (autoplay, Twitch's parent: lrnEmbedFrameSrc) */
  src: string;
  /** the teacher's label for the frame (else the embed code's title), ≤ 200; the facade shows the lesson's title anyway */
  title: string | null;
  aspect: LrnEmbedAspect;
}

export const LRN_EMBED_LIMITS = {
  /** a pasted link or embed code (an embed code of Facebook or SharePoint is long) */
  inputMax: 4000,
  /** the stored `src` */
  srcMax: 2048,
  titleMax: 200,
  /** the stored jsonb (lrn_lessons_embed_chk) */
  jsonMax: 4096,
} as const;

/** Why a paste is refused (`learn_embed_invalid {reason}`; labels: LRN_EMBED_ERROR_LABELS). */
export const LRN_EMBED_ERRORS = [
  'empty', 'too_long', 'not_url', 'not_https', 'bad_scheme', 'credentials', 'blocked_host', 'bad_port', 'no_frame', 'unsupported',
  'needs_embed_code', 'needs_full_link',
] as const;
export type LrnEmbedError = (typeof LRN_EMBED_ERRORS)[number];
export const LRN_EMBED_ERROR_LABELS: Readonly<Record<LrnEmbedError, L>> = {
  empty: { ar: 'الصق رابط الفيديو أو كود التضمين', en: 'Paste the video link or the embed code' },
  too_long: { ar: 'النص أطول من المسموح به', en: 'The text is too long' },
  not_url: { ar: 'هذا ليس رابطًا صالحًا', en: 'This is not a valid link' },
  not_https: { ar: 'يجب أن يبدأ الرابط بـ https://', en: 'The link must start with https://' },
  bad_scheme: { ar: 'نوع الرابط غير مسموح به', en: 'This kind of link is not allowed' },
  credentials: { ar: 'لا يُسمح برابط يحتوي على اسم مستخدم أو كلمة مرور', en: 'A link with a user name or password is not allowed' },
  blocked_host: { ar: 'لا يمكن تضمين صفحة من هذا العنوان', en: 'A page from this address cannot be embedded' },
  bad_port: { ar: 'لا يُسمح برابط على منفذ غير قياسي', en: 'A link on a non-standard port is not allowed' },
  no_frame: { ar: 'لم يُعثر على رابط فيديو في كود التضمين', en: 'No video link was found in the embed code' },
  unsupported: { ar: 'هذا الرابط ليس فيديو واحدًا. انسخ رابط الفيديو نفسه.', en: 'This link is not a single video. Copy the link of the video itself.' },
  needs_embed_code: { ar: 'انسخ كود التضمين من المنصة (مشاركة ← تضمين) والصقه هنا', en: 'Copy the embed code from the platform (Share → Embed) and paste it here' },
  needs_full_link: { ar: 'هذا رابط مختصر. افتحه ثم انسخ الرابط الكامل للفيديو', en: 'This is a short link. Open it, then copy the full link of the video' },
};

/** How a provider's frame is shown (the CSP: §«The CSP decision» in CONTRACTS). */
export interface LrnEmbedProviderInfo {
  /** the platform's name (brands are not translated) */
  label: L;
  kind: 'video' | 'audio' | 'slides';
  aspect: LrnEmbedAspect;
  /** a known platform's links (its logo, «watch on …») open in a normal tab: allow-popups + allow-popups-to-escape-sandbox */
  popups: boolean;
  /** the press-time parameter that starts playback (null: the platform has none we rely on) */
  autoplay: readonly [name: string, value: string] | null;
  /** Twitch: `parent=<the embedding page's host>` at press time (Twitch refuses the frame otherwise) */
  parent?: true;
}

const brand = (s: string): L => ({ ar: s, en: s });
export const LRN_EMBED_PROVIDER_INFO: Readonly<Record<LrnEmbedProvider, LrnEmbedProviderInfo>> = {
  youtube: { label: brand('YouTube'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', '1'] },
  vimeo: { label: brand('Vimeo'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', '1'] },
  gdrive: { label: brand('Google Drive'), kind: 'video', aspect: '16:9', popups: true, autoplay: null },
  gslides: { label: { ar: 'عروض Google التقديمية', en: 'Google Slides' }, kind: 'slides', aspect: '16:9', popups: true, autoplay: null },
  facebook: { label: brand('Facebook'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', 'true'] },
  dailymotion: { label: brand('Dailymotion'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', '1'] },
  loom: { label: brand('Loom'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', '1'] },
  wistia: { label: brand('Wistia'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoPlay', 'true'] },
  bunny: { label: brand('Bunny Stream'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', 'true'] },
  cloudflare: { label: brand('Cloudflare Stream'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', 'true'] },
  microsoft: { label: brand('Microsoft Stream'), kind: 'video', aspect: '16:9', popups: true, autoplay: null },
  tiktok: { label: brand('TikTok'), kind: 'video', aspect: '9:16', popups: true, autoplay: ['autoplay', '1'] },
  twitch: { label: brand('Twitch'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', 'true'], parent: true },
  streamable: { label: brand('Streamable'), kind: 'video', aspect: '16:9', popups: true, autoplay: ['autoplay', '1'] },
  archive: { label: brand('Internet Archive'), kind: 'video', aspect: '4:3', popups: true, autoplay: ['autoplay', '1'] },
  soundcloud: { label: brand('SoundCloud'), kind: 'audio', aspect: 'audio', popups: true, autoplay: ['auto_play', 'true'] },
  spotify: { label: brand('Spotify'), kind: 'audio', aspect: 'audio', popups: true, autoplay: null },
  generic: { label: { ar: 'موقع آخر', en: 'Another website' }, kind: 'video', aspect: '16:9', popups: false, autoplay: null },
};

/** Every frame's sandbox: scripts + its own origin (players need their storage). Never forms, top navigation, modals,
 * downloads, pointer lock or the Presentation API (p9b-int: `allow-presentation` dropped — WebKit does not know it and
 * logged an error for it; the frames filtered it out there anyway). A known platform adds popups that escape the sandbox
 * (its links). */
export const LRN_EMBED_SANDBOX_BASE = 'allow-scripts allow-same-origin';
/** The frame's `allow` (Permissions Policy): exactly these four. */
export const LRN_EMBED_ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
/** The frame's referrer: the embedding page's ORIGIN only, cross-origin. */
export const LRN_EMBED_REFERRER_POLICY = 'strict-origin-when-cross-origin';

export function lrnEmbedSandbox(provider: LrnEmbedProvider): string {
  return LRN_EMBED_PROVIDER_INFO[provider].popups ? `${LRN_EMBED_SANDBOX_BASE} allow-popups allow-popups-to-escape-sandbox` : LRN_EMBED_SANDBOX_BASE;
}

/** The host the facade names («يُعرض من: vimeo.com»): the src's host without `www.`. */
export function lrnEmbedHost(e: Pick<LrnEmbed, 'src'>): string {
  try {
    return new URL(e.src).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * The frame's address AT THE PRESS (never before): the canonical src + the provider's autoplay parameter + Twitch's
 * `parent` (the embedding page's host) + YouTube's widget protocol (`enablejsapi=1&origin=<page origin>`, so the
 * portal hears its time; the site passes no origin). Unknown or malformed → null (the facade stays a facade).
 */
export function lrnEmbedFrameSrc(e: LrnEmbed, ctx: { host: string; origin?: string; autoplay?: boolean }): string | null {
  let u: WhatwgUrl;
  try {
    u = new URL(e.src);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const info = LRN_EMBED_PROVIDER_INFO[e.provider];
  if (!info) return null;
  if (ctx.autoplay !== false && info.autoplay) u.searchParams.set(info.autoplay[0], info.autoplay[1]);
  if (info.parent && ctx.host) u.searchParams.append('parent', ctx.host);
  if (e.provider === 'youtube') {
    u.searchParams.set('rel', '0');
    u.searchParams.set('playsinline', '1');
    if (ctx.origin) {
      u.searchParams.set('enablejsapi', '1');
      u.searchParams.set('origin', ctx.origin);
    }
  }
  return u.href;
}

/** A P1 YouTube lesson (embed null) as the model reads it. */
export function youtubeLrnEmbed(id: string, start?: number | null, title?: string | null): LrnEmbed {
  const src = `https://www.youtube-nocookie.com/embed/${id}${start && start > 0 ? `?start=${Math.floor(start)}` : ''}`;
  return { v: LRN_EMBED_VERSION, provider: 'youtube', src, title: title ?? null, aspect: '16:9' };
}

/* ------------------------------------------------------------------ the parser */

export type LrnEmbedParse =
  | { ok: true; embed: LrnEmbed; /** a YouTube VIDEO: the API stores kind `youtube` with this id */ youtubeId?: string }
  | { ok: false; error: LrnEmbedError };

export interface LrnEmbedParseOptions {
  /**
   * Hosts that are never embedded, with their subdomains: the API passes ECMS_DOMAIN (`ecms.tadreb.live`) and the
   * center's own domains; the editor passes `location.hostname` (a hint: the server decides).
   */
  blockedHosts?: readonly string[];
  /** the teacher's own label (else the embed code's `title`) */
  title?: string | null;
  /** the teacher's choice of shape (else the code's width / height, else the provider's) */
  aspect?: LrnEmbedAspect | null;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const RESERVED_TLD = /\.(?:localhost|local|internal|arpa|test|example|invalid|home|lan|corp)$/i;
const fail = (error: LrnEmbedError): LrnEmbedParse => ({ ok: false, error });

/** Minimal HTML entity decoding of an attribute value (an embed code's src / title). */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|amp|quot|apos|lt|gt|nbsp);?/gi, (m, g: string) => {
    const k = g.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'nbsp') return ' ';
    const n = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}

/** One attribute of a tag's attribute text (quoted either way, or bare). */
function attr(tag: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

/** The nearest allowed shape of a width × height (pixels; a percentage width gives none). */
function aspectOf(w: string | null, h: string | null): LrnEmbedAspect | null {
  const W = w && /^\d{2,5}(?:px)?$/.test(w) ? parseInt(w, 10) : NaN;
  const H = h && /^\d{2,5}(?:px)?$/.test(h) ? parseInt(h, 10) : NaN;
  if (!(W > 0 && H > 0)) return null;
  if (H <= 200 && W / H > 2.5) return 'audio';
  const r = W / H;
  const opts: [LrnEmbedAspect, number][] = [['16:9', 16 / 9], ['4:3', 4 / 3], ['1:1', 1], ['9:16', 9 / 16], ['21:9', 21 / 9]];
  return opts.reduce((best, o) => (Math.abs(Math.log(o[1] / r)) < Math.abs(Math.log(best[1] / r)) ? o : best))[0];
}

/** `t=1h2m3s` / `t=93` / `93s` → seconds (0 when absent or unreadable). */
function seconds(v: string | null | undefined): number {
  if (!v) return 0;
  if (/^\d{1,6}s?$/.test(v)) return parseInt(v, 10);
  const m = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s)?$/.exec(v);
  if (!m || !(m[1] || m[2] || m[3])) return 0;
  return (parseInt(m[1] ?? '0', 10) * 3600) + (parseInt(m[2] ?? '0', 10) * 60) + parseInt(m[3] ?? '0', 10);
}

interface Raw {
  url: string;
  title: string | null;
  aspect: LrnEmbedAspect | null;
}

/** An embed code → its iframe's src (or TikTok's blockquote), title and size. Nothing else of the code is read. */
function fromCode(code: string): Raw | null {
  const iframe = /<iframe\b([^>]*)>/i.exec(code);
  if (iframe) {
    const tag = iframe[1]!;
    const src = attr(tag, 'src');
    if (!src) return null;
    return { url: src.trim(), title: attr(tag, 'title'), aspect: aspectOf(attr(tag, 'width'), attr(tag, 'height')) };
  }
  // TikTok's embed code is a blockquote + a script: only its video URL (cite) / id is read
  const bq = /<blockquote\b([^>]*)>/i.exec(code);
  if (bq && /(?:^|\s)tiktok-embed(?:\s|$)/.test(attr(bq[1]!, 'class') ?? '')) {
    const id = attr(bq[1]!, 'data-video-id');
    const cite = attr(bq[1]!, 'cite');
    if (id && /^\d{15,25}$/.test(id)) return { url: `https://www.tiktok.com/player/v1/${id}`, title: null, aspect: null };
    if (cite) return { url: cite.trim(), title: null, aspect: null };
  }
  return null;
}

type Known = { provider: LrnEmbedProvider; src: string; youtubeId?: string } | LrnEmbedError | null;

const hostIs = (h: string, ...names: string[]): boolean => names.some((n) => h === n || h.endsWith(`.${n}`));

/** A known platform's URL → its canonical embed (null = not a known platform: generic). */
function known(u: WhatwgUrl): Known {
  const h = u.hostname.toLowerCase();
  const p = u.pathname;
  const q = u.searchParams;
  const seg: string[] = p.split('/').filter(Boolean);

  // YouTube: watch?v=, youtu.be/, /embed/, /shorts/, /live/, /v/, youtube-nocookie.com/embed/
  if (hostIs(h, 'youtube.com', 'youtu.be', 'youtube-nocookie.com')) {
    let id: string | null = null;
    if (h === 'youtu.be' || h.endsWith('.youtu.be')) id = seg[0] ?? null;
    else if (seg[0] === 'watch') id = q.get('v');
    else if (seg[0] && ['embed', 'shorts', 'live', 'v', 'e'].includes(seg[0])) id = seg[1] ?? null;
    if (id === 'videoseries' || (!id && q.get('list'))) return 'unsupported';
    if (!id || !YT_ID.test(id)) return 'unsupported';
    const start = seconds(q.get('t') ?? q.get('start') ?? (u.hash.startsWith('#t=') ? u.hash.slice(3) : null));
    return { provider: 'youtube', src: youtubeLrnEmbed(id, start).src, youtubeId: id };
  }

  // Vimeo: vimeo.com/<id>[/<hash>], /channels/x/<id>, /groups/x/videos/<id>, /album/x/video/<id>, player.vimeo.com/video/<id>?h=
  if (hostIs(h, 'vimeo.com')) {
    let id: string | null = null;
    let hash: string | null = q.get('h');
    if (h === 'player.vimeo.com') {
      if (seg[0] === 'video') id = seg[1] ?? null;
    } else {
      const num = (x: string | undefined): x is string => !!x && /^\d{6,12}$/.test(x);
      let i = -1;
      if (num(seg[0])) i = 0; // vimeo.com/<id>[/<hash>]
      else if (seg[0] === 'video' && num(seg[1])) i = 1; // vimeo.com/video/<id>
      else if (seg[0] === 'channels' || seg[0] === 'groups' || seg[0] === 'album' || seg[0] === 'showcase') {
        // a channel's / group's video (channels/<name>/<id>, groups/<name>/videos/<id>); a showcase or an album only
        // with its video (showcase/<n>/video/<id>): the collection alone is not one video
        const v = seg.findIndex((x, k) => k > 0 && (x === 'video' || x === 'videos'));
        if (v > 0 && num(seg[v + 1])) i = v + 1;
        else if (seg[0] === 'channels' && num(seg[2])) i = 2;
      }
      if (i >= 0) {
        id = seg[i]!;
        if (!hash && seg[i + 1] && /^[0-9a-f]{6,20}$/.test(seg[i + 1]!)) hash = seg[i + 1]!;
      }
    }
    if (!id || !/^\d{6,12}$/.test(id)) return 'unsupported';
    const out = new URL(`https://player.vimeo.com/video/${id}`);
    if (hash && /^[0-9a-f]{6,20}$/.test(hash)) out.searchParams.set('h', hash);
    out.searchParams.set('dnt', '1');
    const t = seconds(u.hash.startsWith('#t=') ? u.hash.slice(3) : q.get('t'));
    return { provider: 'vimeo', src: out.href + (t ? `#t=${t}s` : '') };
  }

  // Google Drive: /file/d/<id>/(view|preview|edit), /open?id=, /uc?id= → /file/d/<id>/preview
  if (h === 'drive.google.com') {
    const id = seg[0] === 'file' && seg[1] === 'd' ? seg[2] : (seg[0] === 'open' || seg[0] === 'uc') ? q.get('id') : null;
    if (!id || !/^[A-Za-z0-9_-]{20,100}$/.test(id)) return 'unsupported';
    return { provider: 'gdrive', src: `https://drive.google.com/file/d/${id}/preview` };
  }
  // Google Slides: docs.google.com/presentation/d/<id>/… → /embed
  if (h === 'docs.google.com') {
    if (seg[0] === 'presentation' && seg[1] === 'd' && seg[2] && /^[A-Za-z0-9_-]{20,100}$/.test(seg[2]) && seg[2] !== 'e') {
      return { provider: 'gslides', src: `https://docs.google.com/presentation/d/${seg[2]}/embed?start=false&loop=false` };
    }
    if (seg[0] === 'presentation' && seg[1] === 'd' && seg[2] === 'e' && seg[3] && /^[A-Za-z0-9_-]{20,140}$/.test(seg[3])) {
      return { provider: 'gslides', src: `https://docs.google.com/presentation/d/e/${seg[3]}/embed?start=false&loop=false` };
    }
    return 'unsupported';
  }

  // Facebook: the video plugin (its href), /<page>/videos/<id>, /watch/?v=, /reel/<id>, fb.watch/<code>
  if (hostIs(h, 'facebook.com', 'fb.watch', 'fb.com')) {
    if (seg[0] === 'plugins' && seg[1] === 'video.php') {
      const href = q.get('href');
      if (!href) return 'unsupported';
      let inner: WhatwgUrl;
      try {
        inner = new URL(href);
      } catch {
        return 'unsupported';
      }
      const k = hostIs(inner.hostname.toLowerCase(), 'facebook.com', 'fb.watch', 'fb.com') && !inner.pathname.startsWith('/plugins/') ? known(inner) : null;
      return k && typeof k === 'object' && k.provider === 'facebook' ? k : 'unsupported';
    }
    let video: string | null = null;
    if (h === 'fb.watch' || h.endsWith('.fb.watch')) video = seg[0] && /^[A-Za-z0-9_-]{4,20}$/.test(seg[0]) ? `https://fb.watch/${seg[0]}/` : null;
    else if (seg[0] === 'watch' && q.get('v') && /^\d{5,25}$/.test(q.get('v')!)) video = `https://www.facebook.com/watch/?v=${q.get('v')}`;
    else if (seg[0] === 'reel' && seg[1] && /^\d{5,25}$/.test(seg[1])) video = `https://www.facebook.com/reel/${seg[1]}`;
    else {
      const i = seg.indexOf('videos');
      const id = i >= 0 ? seg.slice(i + 1).find((s) => /^\d{5,25}$/.test(s)) : undefined;
      if (id && i >= 1 && /^[A-Za-z0-9.\-_]{1,80}$/.test(seg[0]!)) video = `https://www.facebook.com/${seg[0]}/videos/${id}/`;
      else if (id) video = `https://www.facebook.com/watch/?v=${id}`;
    }
    if (!video) return 'unsupported';
    const out = new URL('https://www.facebook.com/plugins/video.php');
    out.searchParams.set('href', video);
    out.searchParams.set('show_text', 'false');
    return { provider: 'facebook', src: out.href };
  }

  // Dailymotion: /video/<x…>, dai.ly/<x…>, /embed/video/<x…>, geo.dailymotion.com/player…?video=
  if (hostIs(h, 'dailymotion.com', 'dai.ly')) {
    let id: string | null = null;
    if (h === 'dai.ly') id = seg[0] ?? null;
    else if (seg[0] === 'video') id = seg[1] ?? null;
    else if (seg[0] === 'embed' && seg[1] === 'video') id = seg[2] ?? null;
    else if (h === 'geo.dailymotion.com') id = q.get('video');
    id = id?.split('_')[0] ?? null;
    if (!id || !/^x[a-z0-9]{4,12}$/i.test(id)) return 'unsupported';
    const t = seconds(q.get('start'));
    return { provider: 'dailymotion', src: `https://www.dailymotion.com/embed/video/${id}${t ? `?start=${t}` : ''}` };
  }

  // Loom: /share/<32 hex>, /embed/<32 hex>
  if (hostIs(h, 'loom.com')) {
    const id = (seg[0] === 'share' || seg[0] === 'embed') ? seg[1] : null;
    if (!id || !/^[0-9a-f]{32}$/i.test(id)) return 'unsupported';
    return { provider: 'loom', src: `https://www.loom.com/embed/${id.toLowerCase()}` };
  }

  // Wistia: <account>.wistia.com/medias/<id>, fast.wistia.net/embed/iframe/<id>, fast.wistia.com/embed/medias/<id>
  if (hostIs(h, 'wistia.com', 'wistia.net', 'wi.st')) {
    const i = seg.findIndex((s) => s === 'medias' || s === 'iframe');
    const id = i >= 0 ? seg[i + 1]?.replace(/\.jsonp?$/, '') : null;
    if (!id || !/^[a-z0-9]{10}$/i.test(id)) return 'unsupported';
    return { provider: 'wistia', src: `https://fast.wistia.net/embed/iframe/${id}` };
  }

  // Bunny Stream: iframe.mediadelivery.net/(embed|play)/<library>/<guid>, player.mediadelivery.net/(embed|play)/…
  if (hostIs(h, 'mediadelivery.net')) {
    if ((seg[0] === 'embed' || seg[0] === 'play') && seg[1] && /^\d{1,10}$/.test(seg[1]) && seg[2] && /^[0-9a-f-]{36}$/i.test(seg[2])) {
      return { provider: 'bunny', src: `https://iframe.mediadelivery.net/embed/${seg[1]}/${seg[2].toLowerCase()}` };
    }
    return 'unsupported';
  }

  // Cloudflare Stream: customer-<code>.cloudflarestream.com/<id>/iframe, iframe.videodelivery.net/<id>, (iframe|watch).cloudflarestream.com/<id>
  if (hostIs(h, 'cloudflarestream.com', 'videodelivery.net')) {
    const id = seg[0];
    if (!id || !/^[0-9a-f]{32}$/i.test(id)) return 'unsupported';
    const customer = /^customer-[a-z0-9]{4,40}\.cloudflarestream\.com$/.exec(h);
    return { provider: 'cloudflare', src: customer ? `https://${h}/${id.toLowerCase()}/iframe` : `https://iframe.videodelivery.net/${id.toLowerCase()}` };
  }

  // Microsoft Stream / SharePoint / OneDrive: the EMBED urls only (a share link needs the embed code)
  if (hostIs(h, 'sharepoint.com')) {
    if (/\/_layouts\/15\/embed\.aspx$/i.test(p) && q.get('UniqueId') && /^\{?[0-9a-f-]{36}\}?$/i.test(q.get('UniqueId')!)) {
      if (!/^[a-z0-9-]{1,63}(?:-my)?\.sharepoint\.com$/.test(h)) return 'unsupported';
      const out = new URL(`https://${h}${p}`);
      for (const k of ['UniqueId', 'embed', 'referrer', 'referrerScenario', 'nav']) {
        const v = q.get(k);
        if (v !== null) out.searchParams.set(k, v);
      }
      return { provider: 'microsoft', src: out.href };
    }
    return 'needs_embed_code';
  }
  if (h === 'onedrive.live.com') {
    if (seg[0] === 'embed' && (q.get('resid') || q.get('cid'))) {
      const out = new URL('https://onedrive.live.com/embed');
      for (const k of ['cid', 'resid', 'authkey', 'em']) {
        const v = q.get(k);
        if (v !== null) out.searchParams.set(k, v);
      }
      return { provider: 'microsoft', src: out.href };
    }
    return 'needs_embed_code';
  }
  if (h === '1drv.ms' || h === 'web.microsoftstream.com') return h === '1drv.ms' ? 'needs_embed_code' : 'unsupported';

  // TikTok: /@user/video/<id>, /embed/v2/<id>, /player/v1/<id>; vm. / vt. short links need the full link
  if (hostIs(h, 'tiktok.com')) {
    if (h === 'vm.tiktok.com' || h === 'vt.tiktok.com') return 'needs_full_link';
    const id = seg[1] === 'video' ? seg[2] : (seg[0] === 'embed' && seg[1] === 'v2') ? seg[2] : (seg[0] === 'player' && seg[1] === 'v1') ? seg[2] : seg[0] === 'embed' ? seg[1] : null;
    if (!id || !/^\d{15,25}$/.test(id)) return 'unsupported';
    return { provider: 'tiktok', src: `https://www.tiktok.com/player/v1/${id}` };
  }

  // Twitch: /videos/<id>, clips (clips.twitch.tv/<slug>, /<channel>/clip/<slug>), a channel (live), player.twitch.tv/?video=
  if (hostIs(h, 'twitch.tv')) {
    if (h === 'player.twitch.tv') {
      const v = q.get('video')?.replace(/^v/, '');
      const c = q.get('channel');
      if (v && /^\d{5,15}$/.test(v)) return { provider: 'twitch', src: `https://player.twitch.tv/?video=v${v}&autoplay=false` };
      if (c && /^[A-Za-z0-9_]{3,25}$/.test(c)) return { provider: 'twitch', src: `https://player.twitch.tv/?channel=${c.toLowerCase()}&autoplay=false` };
      return 'unsupported';
    }
    if (h === 'clips.twitch.tv') {
      const slug = seg[0] === 'embed' ? q.get('clip') : seg[0];
      return slug && /^[A-Za-z0-9_-]{4,100}$/.test(slug) ? { provider: 'twitch', src: `https://clips.twitch.tv/embed?clip=${slug}` } : 'unsupported';
    }
    if (seg[0] === 'videos' && seg[1] && /^\d{5,15}$/.test(seg[1])) return { provider: 'twitch', src: `https://player.twitch.tv/?video=v${seg[1]}&autoplay=false` };
    if (seg[1] === 'clip' && seg[2] && /^[A-Za-z0-9_-]{4,100}$/.test(seg[2])) return { provider: 'twitch', src: `https://clips.twitch.tv/embed?clip=${seg[2]}` };
    if (seg.length === 1 && /^[A-Za-z0-9_]{3,25}$/.test(seg[0]!)) return { provider: 'twitch', src: `https://player.twitch.tv/?channel=${seg[0]!.toLowerCase()}&autoplay=false` };
    return 'unsupported';
  }

  // Streamable: /<id>, /e/<id>, /o/<id>
  if (hostIs(h, 'streamable.com')) {
    const id = (seg[0] === 'e' || seg[0] === 'o' || seg[0] === 's') ? seg[1] : seg[0];
    if (!id || !/^[a-z0-9]{4,12}$/i.test(id)) return 'unsupported';
    return { provider: 'streamable', src: `https://streamable.com/e/${id}` };
  }

  // Internet Archive: /details/<identifier>, /embed/<identifier>
  if (h === 'archive.org' || h === 'www.archive.org') {
    const id = (seg[0] === 'details' || seg[0] === 'embed') ? seg[1] : null;
    if (!id || !/^[A-Za-z0-9._-]{3,100}$/.test(id)) return 'unsupported';
    return { provider: 'archive', src: `https://archive.org/embed/${id}` };
  }

  // SoundCloud: soundcloud.com/<user>/<track>[/sets/…], w.soundcloud.com/player/?url=
  if (hostIs(h, 'soundcloud.com')) {
    let target: string | null = null;
    if (h === 'w.soundcloud.com') {
      const inner = q.get('url');
      try {
        const iu = inner ? new URL(inner) : null;
        if (iu && (iu.hostname === 'api.soundcloud.com' || iu.hostname === 'soundcloud.com') && /^\/[A-Za-z0-9/_-]{2,200}$/.test(iu.pathname)) target = `https://${iu.hostname}${iu.pathname}`;
      } catch {
        target = null;
      }
    } else if ((h === 'soundcloud.com' || h === 'm.soundcloud.com') && seg.length >= 2 && seg.every((s) => /^[A-Za-z0-9_-]{1,100}$/.test(s))) {
      target = `https://soundcloud.com/${seg.join('/')}`;
    }
    if (!target) return 'unsupported';
    const out = new URL('https://w.soundcloud.com/player/');
    out.searchParams.set('url', target);
    out.searchParams.set('visual', 'false');
    out.searchParams.set('show_comments', 'false');
    return { provider: 'soundcloud', src: out.href };
  }

  // Spotify: open.spotify.com/[intl-xx/][embed/](track|episode|show|album|playlist)/<22>
  if (h === 'open.spotify.com') {
    const s = seg.filter((x) => !/^intl-[a-z]{2}$/i.test(x) && x !== 'embed');
    if (s.length >= 2 && ['track', 'episode', 'show', 'album', 'playlist'].includes(s[0]!) && /^[A-Za-z0-9]{22}$/.test(s[1]!)) {
      return { provider: 'spotify', src: `https://open.spotify.com/embed/${s[0]}/${s[1]}` };
    }
    return 'unsupported';
  }
  return null;
}

/**
 * A pasted share link or embed code → the canonical embed (or why not). Pure; never throws. The API runs it on every
 * write (the stored `embed` is only ever its output), the editor on every keystroke for the preview.
 */
export function parseLrnEmbed(input: string, opts: LrnEmbedParseOptions = {}): LrnEmbedParse {
  const text = (input ?? '').trim();
  if (!text) return fail('empty');
  if (text.length > LRN_EMBED_LIMITS.inputMax) return fail('too_long');
  let raw: Raw;
  if (text.includes('<')) {
    const r = fromCode(text);
    if (!r) return fail('no_frame');
    raw = r;
  } else {
    raw = { url: text, title: null, aspect: null };
  }
  let url = raw.url.trim();
  if (url.startsWith('//')) url = `https:${url}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(url) ? `https://${url}` : url;
  let u: WhatwgUrl;
  try {
    u = new URL(url);
  } catch {
    return fail('not_url');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('bad_scheme');
  if (u.username || u.password) return fail('credentials');
  const host = u.hostname.toLowerCase();
  if (!host || !host.includes('.') || host.startsWith('[') || /^[0-9.]+$/.test(host) || RESERVED_TLD.test(host) || host.endsWith('.')) return fail('blocked_host');
  for (const b of opts.blockedHosts ?? []) {
    const bl = b.toLowerCase().replace(/^\.+/, '');
    if (bl && (host === bl || host.endsWith(`.${bl}`))) return fail('blocked_host');
  }
  const k = known(u);
  if (typeof k === 'string') return fail(k);
  const title = (opts.title ?? raw.title ?? '').replace(/\s+/g, ' ').trim().slice(0, LRN_EMBED_LIMITS.titleMax) || null;
  if (k) {
    const info = LRN_EMBED_PROVIDER_INFO[k.provider];
    const aspect = info.aspect === 'audio' ? 'audio' : (opts.aspect && opts.aspect !== 'audio' ? opts.aspect : raw.aspect && raw.aspect !== 'audio' ? raw.aspect : info.aspect);
    const embed: LrnEmbed = { v: LRN_EMBED_VERSION, provider: k.provider, src: k.src, title, aspect };
    return k.youtubeId ? { ok: true, embed, youtubeId: k.youtubeId } : { ok: true, embed };
  }
  if (u.protocol !== 'https:') return fail('not_https');
  if (u.port && u.port !== '443') return fail('bad_port');
  u.hash = u.hash.length > 200 ? '' : u.hash;
  const src = u.href;
  if (src.length > LRN_EMBED_LIMITS.srcMax) return fail('too_long');
  const aspect = opts.aspect ?? raw.aspect ?? LRN_EMBED_PROVIDER_INFO.generic.aspect;
  return { ok: true, embed: { v: LRN_EMBED_VERSION, provider: 'generic', src, title, aspect } };
}

/**
 * Is a stored embed what the parser makes of its own src (the API's read-side guard, the specs' fixed point)? A row
 * that fails it is shown as nothing (the facade with «تعذّر عرض الفيديو»), never framed.
 */
export function isCanonicalLrnEmbed(e: unknown, opts: Pick<LrnEmbedParseOptions, 'blockedHosts'> = {}): e is LrnEmbed {
  if (!e || typeof e !== 'object') return false;
  const x = e as Partial<LrnEmbed>;
  if (x.v !== LRN_EMBED_VERSION || typeof x.src !== 'string' || !LRN_EMBED_PROVIDERS.includes(x.provider as LrnEmbedProvider)) return false;
  if (!LRN_EMBED_ASPECTS.includes(x.aspect as LrnEmbedAspect)) return false;
  if (x.title !== null && (typeof x.title !== 'string' || x.title.length > LRN_EMBED_LIMITS.titleMax)) return false;
  const r = parseLrnEmbed(x.src, opts);
  return r.ok && r.embed.provider === x.provider && r.embed.src === x.src;
}

/**
 * The frame origins a page with these embeds needs — informative (the SPA's CSP is `frame-src 'self' https:` on center
 * hosts while learning runs, and a site page with an embed facade gets `frame-src https:`; CONTRACTS «The CSP decision»).
 */
export function lrnEmbedOrigin(e: Pick<LrnEmbed, 'src'>): string | null {
  try {
    const u = new URL(e.src);
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}
