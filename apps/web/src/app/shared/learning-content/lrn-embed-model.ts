/**
 * OWNER: player-embeds (Phase 9b). The pure rules of the press-to-load facade of a lesson from another platform
 * (`ecms-lrn-embed`, lrn-embed.ts; @ecms/shared learning/embed.ts; docs/CONTRACTS.md «Phase 9b — step 0»): what the
 * facade says, and the frame it opens AT THE PRESS — never before. Shared by the staff lesson editor's preview and the
 * learner's lesson page (a YouTube lesson too: its frame listens to the widget protocol so the portal hears its time).
 *
 * The frame's address is lrnEmbedFrameSrc() of an embed that passes isCanonicalLrnEmbed() HERE again (the API stored
 * and checked it; the component checks once more before framing, with this page's own host blocked): anything else is
 * never framed. The component creates the frame itself (frameAttributes: the sandbox, allow and referrer set before
 * the address — Angular refuses bindings to them on an iframe, NG0910 — and only the sandbox tokens the browser knows);
 * lrn-embed-model.spec.ts pins them to the shared constants.
 */
import {
  LRN_EMBED_ALLOW, LRN_EMBED_AUDIO_HEIGHT, LRN_EMBED_PROVIDER_INFO, LRN_EMBED_REFERRER_POLICY, isCanonicalLrnEmbed, lrnEmbedFrameSrc, lrnEmbedHost, lrnEmbedSandbox,
  type L, type LrnEmbed, type LrnEmbedAspect,
} from '@ecms/shared';

const l = (ar: string, en: string): L => ({ ar, en });

/** The facade's texts (the content kit has no translation scope of its own: staff and portal both use it). Egyptian MSA. */
export const LRN_EMBED_TEXT = {
  playVideo: l('تشغيل الفيديو', 'Play the video'),
  playAudio: l('تشغيل المقطع الصوتي', 'Play the audio'),
  playSlides: l('عرض الشرائح', 'Show the slides'),
  /** «يُعرض من: vimeo.com» — the host is drawn left to right after it */
  from: l('يُعرض من:', 'Shown from:'),
  /**
   * security review #12: after the press, under the frame (outside it: nothing the framed page draws can cover it), for a
   * page of any other website (`generic`)
   */
  external: l('موقع خارجي: لا تكتب فيه رقم المحمول أو أي كلمة مرور.', 'An outside website: do not type a phone number or any password into it.'),
  /** {{platform}}: the platform's name */
  hint: l('لا يُحمَّل مشغّل {{platform}} إلا بعد الضغط.', 'The {{platform}} player loads only after you press.'),
  missing: l('تعذّر عرض هذا الفيديو.', 'This video cannot be shown.'),
  frameTitle: l('{{title}} — من {{platform}}', '{{title}} — from {{platform}}'),
} as const;

/** The line under a pressed frame (security review #12): «يُعرض من: <host>», for every kind of embed. */
export const LRN_EMBED_SOURCE_TID = 'lrn-embed-source';

/** The frame a press opens (null: not canonical, or no frame can be built — the facade says it cannot be shown). */
export interface LrnEmbedFrame {
  src: string;
  /** which static sandbox the template uses: a known platform's (its own links open a tab) or the generic one */
  popups: boolean;
  /** exactly lrnEmbedSandbox(provider) (the template's static attribute) */
  sandbox: string;
}

export interface LrnEmbedFrameContext {
  /** this page's host: Twitch's `parent`, and never framed itself */
  host: string;
  /** YouTube's widget protocol: the page's origin (the portal listens to the time); absent = no listening */
  origin?: string;
  /** YouTube only: where to start (the learner's last position), seconds; > 1 replaces the embed's own start */
  startAt?: number;
}

/** The embed is one the parser makes of its own src, and not of this page's host. */
export function embedFrameable(e: LrnEmbed | null | undefined, host: string): e is LrnEmbed {
  return !!e && isCanonicalLrnEmbed(e, { blockedHosts: host ? [host] : [] });
}

/** The frame of a press (lrnEmbedFrameSrc + the YouTube resume point). */
export function embedFrameFor(e: LrnEmbed | null | undefined, ctx: LrnEmbedFrameContext): LrnEmbedFrame | null {
  if (!embedFrameable(e, ctx.host)) return null;
  let src = lrnEmbedFrameSrc(e, { host: ctx.host, origin: ctx.origin, autoplay: true });
  if (!src) return null;
  if (e.provider === 'youtube' && ctx.startAt !== undefined && ctx.startAt > 1) {
    const u = new URL(src);
    u.searchParams.set('start', String(Math.floor(ctx.startAt)));
    src = u.href;
  }
  const popups = LRN_EMBED_PROVIDER_INFO[e.provider].popups;
  return { src, popups, sandbox: lrnEmbedSandbox(e.provider) };
}

/**
 * The frame's attributes, set BEFORE its address (the sandbox must be in place when it navigates): the provider's
 * sandbox (lrnEmbedSandbox) with only the tokens this browser knows (`supports`: an unknown token would be logged as an
 * error), the Permissions Policy, the referrer, fullscreen, a title. Exactly the step-0 rules.
 */
export function frameAttributes(f: LrnEmbedFrame, title: string, supports: (token: string) => boolean = () => true): Record<string, string> {
  return {
    sandbox: f.sandbox.split(/\s+/).filter((t) => t && supports(t)).join(' '),
    allow: LRN_EMBED_ALLOW,
    referrerpolicy: LRN_EMBED_REFERRER_POLICY,
    allowfullscreen: '',
    title,
  };
}

/** The facade's main line by what the platform shows. */
export function embedPlayText(e: LrnEmbed | null | undefined): L {
  const kind = e ? LRN_EMBED_PROVIDER_INFO[e.provider]?.kind : 'video';
  return kind === 'audio' ? LRN_EMBED_TEXT.playAudio : kind === 'slides' ? LRN_EMBED_TEXT.playSlides : LRN_EMBED_TEXT.playVideo;
}

/** The platform's name (brands are not translated; `generic` is «موقع آخر»). */
export const embedPlatform = (e: LrnEmbed | null | undefined): L => (e ? LRN_EMBED_PROVIDER_INFO[e.provider]?.label ?? LRN_EMBED_PROVIDER_INFO.generic.label : LRN_EMBED_PROVIDER_INFO.generic.label);

/** The host the facade names («يُعرض من: vimeo.com»). */
export const embedHost = (e: LrnEmbed | null | undefined): string => (e ? lrnEmbedHost(e) : '');

/** The box's shape: a CSS aspect-ratio, or a fixed height for an audio strip. */
export function embedBox(e: LrnEmbed | null | undefined): { ratio: string | null; height: number | null } {
  const aspect: LrnEmbedAspect = e?.aspect ?? '16:9';
  if (aspect === 'audio') return { ratio: null, height: (e && LRN_EMBED_AUDIO_HEIGHT[e.provider]) || 166 };
  const [w, h] = aspect.split(':');
  return { ratio: `${w} / ${h}`, height: null };
}

/** `{{name}}` placeholders of the texts above. */
export const fillEmbedText = (s: string, vars: Readonly<Record<string, string>>): string => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? '');

/* ------------------------------------------------------------------ YouTube's widget protocol (the portal's progress) */

/** YouTube's player states: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. */
export const YT_PLAYING = 1;
export const YT_ENDED = 0;

/** A widget-protocol message of the YouTube player → its time / state / duration (null: not one). */
export function youtubeWidgetInfo(data: unknown): { time?: number; state?: number; duration?: number } | null {
  let m: unknown = data;
  if (typeof data === 'string') {
    try {
      m = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!m || typeof m !== 'object') return null;
  const o = m as { event?: unknown; info?: unknown };
  if (o.event === 'onStateChange' && typeof o.info === 'number') return { state: o.info };
  if ((o.event === 'infoDelivery' || o.event === 'initialDelivery') && o.info && typeof o.info === 'object') {
    const i = o.info as { currentTime?: unknown; playerState?: unknown; duration?: unknown };
    const out: { time?: number; state?: number; duration?: number } = {};
    if (typeof i.currentTime === 'number') out.time = i.currentTime;
    if (typeof i.playerState === 'number') out.state = i.playerState;
    if (typeof i.duration === 'number') out.duration = i.duration;
    return out;
  }
  return null;
}

/** The origin of a frame's address (the messages' check). */
export function frameOrigin(src: string): string | null {
  try {
    return new URL(src).origin;
  } catch {
    return null;
  }
}
