/**
 * The kit's gates (docs/CAMPAIGNS.md §12):
 *  - copy: Google RSA counts (15 headlines ≤ 30, 4 descriptions ≤ 90, paths ≤ 15, counted in Unicode code points,
 *    distinct, no «!»), Meta headline ≤ 40 / description ≤ 30, TikTok ad text ≤ 100, Google assets' limits;
 *  - language and claims: no colloquial word or «Avoid» term of docs/ARABIC-STYLE.md in any visible Arabic text
 *    (the keywords may be colloquial), Western digits only, no superlative / testimonial / customer-count wording, and
 *    every number one of the owner's (14 days, the prices of prices.ts — the plans' and the pack's, from the shared
 *    data —, 10 months, 80 mm, A4); «التعلّم»'s protection said only in the approved P2 words (claims.md), never DRM or
 *    «لا يمكن تسجيله»;
 *  - «التعلّم» named only as part of «باقة التعلّم» (a text that names it names the plan too; Phase 11);
 *  - the storyboards: every concept with a 15 s and a 30 s cut in Arabic AND English (Phase 11), every cut as long as
 *    its format, every caption inside its scene;
 *  - the music record (music/tracks.json, its licence snapshot; `--kit`: the files and their sha256), and the tour's
 *    captions (docs/design/copy/tour.md, tour-deck.ts) through the same text rules;
 *  - UTM: every ready URL on ecms.tadreb.live, an allowed landing (the fixed pages, and every live feature page read
 *    from the CMS seed, pages.ts), the convention's source / medium / campaign / content / term; Meta ad names =
 *    utm_content;
 *  - keywords: no duplicate, every ad group with keywords, no negative that blocks a keyword;
 *  - budget: every phase's shares sum to 100%, the month's projected spend under the 15,000 EGP ceiling;
 *  - CSVs: docs/campaigns/*.csv parse (RFC 4180), their headers, a cell per column, and they equal what docs.ts
 *    generates (and so do the generated blocks of docs/CAMPAIGNS.md);
 *  - `--kit`: the rendered kit's manifest — every expected file present and passing its spec check (`--concept <name>`:
 *    one concept's files only, for a concept added to a released kit; `a,b,c` for several).
 *
 *   npx tsx scripts/campaign/check.ts [--kit [--concept <name>[,<name>…]]]
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AD_GROUPS, BUDGET, BUDGET_PLAN, CAMPAIGN_RE, CONTENT_RE, CTWA_GREETING, GOOGLE_ASSETS, KEYWORDS, MEDIUMS, META_ADS, META_COPY, META_LIVE_COPY, NEGATIVES, RSA_LIMITS,
  SITE, SOURCES, TIKTOK_ADS, daily, urlTable, type Medium, type Source,
} from './copy.js';
import { CSV_HEADERS, csvFiles, differences, len, parseCsv } from './docs.js';
import { COMMON, CONCEPTS, CUTS, KIT, LANGS, ROOT, VIDEO_FORMATS } from './kit.js';
import { musicProblems } from './music.js';
import { FEATURES_OVERVIEW, featureSlugs, landingPaths } from './pages.js';
import { PRICE_NUMBERS } from './prices.js';
import { tourStoryboardProblems } from './tour-board.js';
import { tourDeckProblems, tourTexts } from './tour-deck.js';

/* ------------------------------------------------------------------------------------------------ the visible texts */

export interface Text { where: string; lang: 'ar' | 'en'; text: string }

export function visibleTexts(): Text[] {
  const t: Text[] = [];
  const add = (where: string, lang: 'ar' | 'en', text: string | undefined) => { if (text) t.push({ where, lang, text }); };
  for (const c of CONCEPTS) for (const l of ['ar', 'en'] as const) {
    add(`kit ${c.id} headline`, l, c.headline[l]);
    add(`kit ${c.id} benefit`, l, c.benefit[l]);
    add(`kit ${c.id} chip`, l, c.chip?.[l]);
  }
  for (const [k, v] of Object.entries(COMMON)) if (typeof v !== 'string') for (const l of ['ar', 'en'] as const) add(`kit common.${k}`, l, v[l]);
  for (const c of CUTS) for (const l of c.langs) for (const s of c.scenes) {
    if (s.kind === 'hook') { add(`video ${c.concept} ${c.seconds}s hook`, l, s.title[l]); add(`video ${c.concept} ${c.seconds}s hook sub`, l, s.sub?.[l]); }
    if (s.kind === 'pic') for (const cp of s.caps) add(`video ${c.concept} ${c.seconds}s caption`, l, cp.text[l]);
  }
  for (const [k, v] of Object.entries(META_COPY)) for (const l of ['ar', 'en'] as const) for (const f of ['primary', 'headline', 'description'] as const) add(`meta ${k} ${f}`, l, v[l][f]);
  // 2026-10-29: the live ads' text 1 / text 2 with their headlines and descriptions (§13.5)
  for (const [k, v] of Object.entries(META_LIVE_COPY)) for (const l of ['ar', 'en'] as const) for (const [f, text] of Object.entries(v![l])) add(`meta live ${k} ${f}`, l, text);
  for (const l of ['ar', 'en'] as const) add('meta click-to-WhatsApp greeting', l, CTWA_GREETING[l]);
  for (const g of AD_GROUPS) {
    g.headlines.forEach((h, i) => add(`rsa ${g.id} headline ${i + 1}`, g.lang, h));
    g.descriptions.forEach((d, i) => add(`rsa ${g.id} description ${i + 1}`, g.lang, d));
    g.paths.forEach((p, i) => add(`rsa ${g.id} path${i + 1}`, g.lang, p));
  }
  // a price asset's lines are read with its name (the Learning plan's line 2 says what «باقة التعلّم» adds)
  for (const a of GOOGLE_ASSETS) { add(`google ${a.kind}`, a.lang, a.text); if (a.kind !== 'snippet') { add(`google ${a.kind} line1`, a.lang, a.line1); add(`google ${a.kind} line2`, a.lang, a.line2 && (a.kind === 'price' ? `${a.text}: ${a.line2}` : a.line2)); } }
  for (const a of TIKTOK_ADS) add(`tiktok ${a.name}`, a.lang, a.text);
  return t;
}

/* ------------------------------------------------------------------------------------------------ language and claims */

/** docs/ARABIC-STYLE.md: the colloquial words (rule 1) and the glossary's «Avoid» terms that are never right. */
const COLLOQUIAL = ['مش', 'ده', 'دي', 'اللي', 'عايز', 'لسه', 'إيه', 'فين', 'كده', 'دلوقتي', 'النهارده', 'بكرة', 'امبارح', 'تاني', 'تانية', 'عشان', 'علشان', 'مفيش', 'خلاص', 'برضه', 'كمان', 'إزاي', 'زي', 'بتاع', 'هيتم', 'بيتم', 'ياريت', 'معلش'];
const AVOID = ['سنتر', 'السنتر', 'سناتر', 'السناتر', 'سيستم', 'السيستم', 'الموبايل', 'موبايل', 'الجوال', 'الباسورد', 'الكورس', 'الكورسات', 'كورس', 'اللينك', 'اللوجو', 'السيرفر', 'الباركود', 'الكيوسك', 'غايب', 'ميعاد', 'الامتحان', 'كارنيه', 'الكارنيه', 'بيزنس', 'الشات', 'رسايل', 'الليدز'];
const HAMZA = ['اضافة', 'الغاء', 'اعادة', 'ارسال', 'الارسال', 'اعدادات', 'انشاء', 'اخرى', 'اكثر', 'اقل', 'الى', 'اذا', 'ايضا', 'إستيراد', 'إشتراك', 'إختيار', 'إستخدام'];
const AR = '\\u0600-\\u06FF';
const word = (w: string) => new RegExp(`(?<![${AR}])(?:[وفبلك]{0,2})${w}(?![${AR}])`, 'u');
const bare = (w: string) => new RegExp(`(?<![${AR}])${w}(?![${AR}])`, 'u');

/** Wording the owner forbids: superlatives, rankings, testimonials, customer counts, guarantees. */
const FORBIDDEN = [/#\s?1\b/i, /رقم\s?1/, /الأفضل/, /أفضل/, /الأول في/, /\bbest\b/i, /\bleading\b/i, /number one/i, /\bno\.?\s?1\b/i, /آلاف/, /مئات/, /\bthousands\b/i, /\bhundreds\b/i, /عملاؤنا|عملائنا/, /\bour customers\b/i, /يثق بنا|موثوق من/, /trusted by/i, /مضمون|نضمن/, /guarantee/i, /\bfree forever\b/i, /مجاني مدى الحياة/];

/** The only numbers a visible text may carry (the owner's facts; Phase 10: the plans' and the pack's prices of the shared data). */
const NUMBERS = new Set(['14', '10', '80', '4', ...PRICE_NUMBERS]);

/**
 * Phase 10 (S7): «التعلّم»'s protection is said ONLY in the owner's approved P2 words (docs/design/copy/learning/claims.md,
 * «P2 — approved by the owner as written», backed by docs/LEARNING.md §6): a text that names encryption, the watermark
 * or the device rule must say it with one of these lines, verbatim; and never DRM, «recording is impossible», filming
 * or the P3 app's capture blocking (claims.md «Forbidden, in every phase»). claimsFile() checks the lines are claims.md's.
 */
export const P2_LINES: Record<'ar' | 'en', readonly string[]> = {
  ar: ['فيديوهات مشفّرة لا تعمل خارج حساب الطالب', 'مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة', 'علامة مائية متحركة تكشف من سرّب الفيديو'],
  en: ['encrypted videos that do not play outside the student’s account', 'one device at a time, and a limit on devices', 'a moving watermark that reveals who leaked the video'],
};
const PROTECTION = { ar: /مشفّر|مشفر|علامة مائية|جهاز واحد/, en: /encrypt|watermark|one device/i } as const;
const FORBIDDEN_PROTECTION = [/DRM/i, /لا يمكن تسجيل|يمنع (?:تسجيل|التسجيل|التصوير)|منع تسجيل الشاشة|حماية كاملة/, /cannot be recorded|can['’]t be recorded|impossible to record|prevents? (?:recording|filming)|blocks? (?:screen )?recording|full protection/i];

/** The protection words of a text, after its approved lines are taken out (the EN lines compared case-insensitively, the device line also without its comma). */
export function protectionProblems(t: Text): string[] {
  const p: string[] = [];
  for (const re of FORBIDDEN_PROTECTION) if (re.test(t.text)) p.push(`${t.where}: a protection claim the owner never approved ${re} in «${t.text}»`);
  let rest = t.lang === 'ar' ? t.text : t.text.toLowerCase();
  for (const line of P2_LINES[t.lang]) {
    const l = t.lang === 'ar' ? line : line.toLowerCase();
    rest = rest.split(l).join(' ').split(l.replace(',', '')).join(' ');
  }
  if (PROTECTION[t.lang].test(rest)) p.push(`${t.where}: protection said outside the approved P2 lines (docs/design/copy/learning/claims.md) in «${t.text}»`);
  return p;
}

/** The P2 lines above are claims.md's own (its «P2» table). */
export function claimsFile(): string[] {
  const md = readFileSync(resolve(ROOT, 'docs/design/copy/learning/claims.md'), 'utf8').toLowerCase();
  return [...P2_LINES.ar, ...P2_LINES.en].filter((l) => !md.includes(l.toLowerCase())).map((l) => `claims.md has no approved line «${l}»`);
}

export function languageProblems(): string[] {
  return [...visibleTexts(), ...tourTexts()].flatMap(textProblems);
}

/** Phase 11 (owner, docs/PHASE11-PLAN.md «Rules for every package»): «التعلّم» is named as part of «باقة التعلّم». */
const LEARNING_WORD = /(?<![\u0600-\u06FF])(?:[وفبلك]{0,2})(?:التعلّم|التعلم)(?![\u0600-\u06FF])/u;
const LEARNING_PLAN = /باقة (?:التعلّم|التعلم)/u;

/** One visible text against the style guide and the claims rules. */
export function textProblems(t: Text): string[] {
  const p: string[] = [];
  {
    if (t.lang === 'ar') {
      for (const w of COLLOQUIAL) if ((['مش', 'ده', 'دي', 'زي'].includes(w) ? bare(w) : word(w)).test(t.text)) p.push(`${t.where}: colloquial «${w}» in «${t.text}»`);
      for (const w of AVOID) if (word(w).test(t.text)) p.push(`${t.where}: «${w}» is an Avoid term (docs/ARABIC-STYLE.md) in «${t.text}»`);
      for (const w of HAMZA) if (bare(w).test(t.text)) p.push(`${t.where}: hamza «${w}» in «${t.text}»`);
    }
    if (/[٠-٩۰-۹]/.test(t.text)) p.push(`${t.where}: Arabic-Indic digits (use Western digits) in «${t.text}»`);
    for (const re of FORBIDDEN) if (re.test(t.text)) p.push(`${t.where}: forbidden claim wording ${re} in «${t.text}»`);
    for (const n of t.text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) if (!NUMBERS.has(n)) p.push(`${t.where}: the number ${n} is not one of the owner's facts («${t.text}»)`);
    p.push(...protectionProblems(t));
    if (t.lang === 'ar' && LEARNING_WORD.test(t.text) && !LEARNING_PLAN.test(t.text)) p.push(`${t.where}: «التعلّم» without «باقة التعلّم» in «${t.text}»`);
  }
  return p;
}

/* ------------------------------------------------------------------------------------------------ lengths */

export function lengthProblems(): string[] {
  const p: string[] = [];
  for (const g of AD_GROUPS) {
    if (g.headlines.length !== RSA_LIMITS.headlines) p.push(`rsa ${g.id}: ${g.headlines.length} headlines, want ${RSA_LIMITS.headlines}`);
    if (g.descriptions.length !== RSA_LIMITS.descriptions) p.push(`rsa ${g.id}: ${g.descriptions.length} descriptions, want ${RSA_LIMITS.descriptions}`);
    g.headlines.forEach((h, i) => { if (len(h) > RSA_LIMITS.headline) p.push(`rsa ${g.id} headline ${i + 1}: ${len(h)} > ${RSA_LIMITS.headline} «${h}»`); if (h.includes('!')) p.push(`rsa ${g.id} headline ${i + 1}: «!» is not allowed in a headline`); });
    g.descriptions.forEach((d, i) => { if (len(d) > RSA_LIMITS.description) p.push(`rsa ${g.id} description ${i + 1}: ${len(d)} > ${RSA_LIMITS.description} «${d}»`); });
    g.paths.forEach((x, i) => { if (len(x) > RSA_LIMITS.path) p.push(`rsa ${g.id} path${i + 1}: ${len(x)} > ${RSA_LIMITS.path}`); if (/\s/.test(x)) p.push(`rsa ${g.id} path${i + 1}: no spaces in a display path`); });
    const seen = new Set<string>();
    for (const h of g.headlines) { const k = h.toLowerCase(); if (seen.has(k)) p.push(`rsa ${g.id}: duplicate headline «${h}»`); seen.add(k); }
    if (!KEYWORDS.some((k) => k.group === g.id)) p.push(`rsa ${g.id}: no keyword`);
  }
  for (const [k, v] of Object.entries(META_COPY)) for (const l of ['ar', 'en'] as const) {
    if (len(v[l].headline) > 40) p.push(`meta ${k} ${l} headline: ${len(v[l].headline)} > 40`);
    if (len(v[l].description) > 30) p.push(`meta ${k} ${l} description: ${len(v[l].description)} > 30`);
    if (len(v[l].primary) > 600) p.push(`meta ${k} ${l} primary text: ${len(v[l].primary)} > 600`);
  }
  for (const [k, v] of Object.entries(META_LIVE_COPY)) for (const l of ['ar', 'en'] as const) {
    const m = v![l];
    for (const h of [m.headline1, m.headline2]) if (len(h) > 40) p.push(`meta live ${k} ${l} headline «${h}»: ${len(h)} > 40`);
    for (const d of [m.description1, m.description2]) if (len(d) > 30) p.push(`meta live ${k} ${l} description «${d}»: ${len(d)} > 30`);
    for (const t of [m.text1, m.text2]) if (len(t) > 600) p.push(`meta live ${k} ${l} primary text: ${len(t)} > 600`);
  }
  for (const a of TIKTOK_ADS) if (len(a.text) > 100 || len(a.text) < 12) p.push(`tiktok ${a.name}: ad text ${len(a.text)} characters (12–100)`);
  for (const a of GOOGLE_ASSETS) {
    if (len(a.text) > a.limit) p.push(`google ${a.kind} «${a.text}»: ${len(a.text)} > ${a.limit}`);
    const lineMax = a.kind === 'sitelink' ? 35 : a.kind === 'price' ? 25 : Infinity;
    for (const line of [a.line1, a.line2]) if (line && a.kind !== 'snippet' && len(line) > lineMax) p.push(`google ${a.kind} «${a.text}» line «${line}»: ${len(line)} > ${lineMax}`);
  }
  return p;
}

/* ------------------------------------------------------------------------------------------------ UTM */

/**
 * Where an ad may land: the fixed pages and, Phase 11, every live feature page of the CMS seed (pages.ts: the «قريبًا»
 * desktop page is not one) and the features overview — read from the seed, so a page W1 adds joins by itself.
 * 2026-10-29: the ad landings `/p/*` are read from the seed too (pages.ts `landingPaths`): a concept whose landing is
 * not seeded yet (e.g. /p/accounting before its page lands) fails here instead of sending ads to a 404.
 */
export const ALLOWED_PATHS = new Set(
  ['/', '/pricing', '/signup', '/demo', ...landingPaths(), FEATURES_OVERVIEW, ...featureSlugs().map((s) => `/features/${s}`)]
    .flatMap((x) => [x, x === '/' ? '/en' : `/en${x}`]),
);
const MEDIUM_OF: Record<Source, Medium[]> = { facebook: ['paid_social'], instagram: ['paid_social'], google: ['cpc'], tiktok: ['paid_video'] };

export function utmProblems(): string[] {
  const p: string[] = [];
  const site = new URL(SITE);
  for (const r of urlTable()) {
    const where = `${r.platform} ${r.adOrGroup} (${r.campaign})`;
    if (!CAMPAIGN_RE.test(r.campaign)) p.push(`${where}: campaign name outside p7_<objective>_<audience>_<yyyymm>`);
    if (!CONTENT_RE.test(r.content)) p.push(`${where}: utm_content «${r.content}» outside <creative>_<ratio>_v<n>`);
    if (r.url.startsWith('https://wa.me/')) continue; // Click-to-WhatsApp: no site URL
    let u: URL;
    try { u = new URL(r.url.replace('{keyword}', 'k')); } catch { p.push(`${where}: not a URL`); continue; }
    if (u.origin !== site.origin) p.push(`${where}: not on ${site.origin}`);
    if (!ALLOWED_PATHS.has(u.pathname)) p.push(`${where}: ${u.pathname} is not a campaign destination`);
    const q = u.searchParams;
    const src = q.get('utm_source') as Source;
    if (!SOURCES.includes(src)) p.push(`${where}: utm_source ${src}`);
    if (!MEDIUMS.includes(q.get('utm_medium') as Medium) || !MEDIUM_OF[src]?.includes(q.get('utm_medium') as Medium)) p.push(`${where}: utm_medium ${q.get('utm_medium')} for ${src}`);
    if (q.get('utm_campaign') !== r.campaign) p.push(`${where}: utm_campaign differs`);
    if (q.get('utm_content') !== r.content) p.push(`${where}: utm_content differs`);
    if (r.platform === 'google' ? !r.url.endsWith('&utm_term={keyword}') : q.has('utm_term')) p.push(`${where}: utm_term`);
    for (const k of q.keys()) if (!['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].includes(k)) p.push(`${where}: unexpected parameter ${k}`);
  }
  const names = new Set<string>();
  for (const a of META_ADS) { const k = `${a.campaign}|${a.name}`; if (names.has(k)) p.push(`meta: ad ${a.name} twice in ${a.campaign}`); names.add(k); }
  const files = new Set(parseCsv(csvFiles().get('creatives.csv')!).slice(1).map((r) => r[0]!.split('/').pop()!));
  for (const a of META_ADS) for (const f of a.assets) if (!files.has(f)) p.push(`meta ${a.name}: asset ${f} is not in the kit`);
  for (const a of TIKTOK_ADS) if (!files.has(a.asset)) p.push(`tiktok ${a.name}: asset ${a.asset} is not in the kit`);
  return p;
}

/* ------------------------------------------------------------------------------------------------ storyboards */

/** Every concept with a 15 s and a 30 s cut in both languages; every cut as long as its format; captions inside their scene. */
export function storyboardProblems(): string[] {
  const p: string[] = [];
  for (const c of CONCEPTS) for (const lang of LANGS) for (const seconds of [...new Set(VIDEO_FORMATS.map((f) => f.seconds))]) {
    const cuts = CUTS.filter((x) => x.concept === c.id && x.seconds === seconds && x.langs.includes(lang));
    if (cuts.length !== 1) p.push(`storyboard ${c.id} ${lang} ${seconds} s: ${cuts.length} cuts, want one`);
  }
  for (const cut of CUTS) {
    const w = `storyboard ${cut.concept} ${cut.langs.join('+')} ${cut.seconds} s`;
    const total = cut.scenes.reduce((a, s) => a + s.dur, 0);
    if (Math.abs(total - cut.seconds) > 0.01) p.push(`${w}: the scenes last ${total.toFixed(2)} s`);
    if (cut.scenes[0]?.kind !== 'hook' || cut.scenes.at(-1)?.kind !== 'end') p.push(`${w}: a hook first and the end card last`);
    for (const s of cut.scenes) {
      if (s.kind === 'hook') for (const l of cut.langs) if (!s.title[l]) p.push(`${w}: no ${l} hook`);
      if (s.kind !== 'pic') continue;
      for (const cp of s.caps) {
        for (const l of cut.langs) if (!cp.text[l]) p.push(`${w}: a caption without its ${l} text`);
        if (cp.at < 0 || cp.at >= s.dur || (cp.to != null && (cp.to <= cp.at || cp.to > s.dur))) p.push(`${w}: a caption outside its scene (${cp.at}–${cp.to ?? s.dur} of ${s.dur} s)`);
      }
    }
  }
  return p;
}

/* ------------------------------------------------------------------------------------------------ keywords */

const tokens = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
function containsPhrase(text: string, phrase: string): boolean {
  const a = tokens(text);
  const b = tokens(phrase);
  for (let i = 0; i + b.length <= a.length; i++) if (b.every((w, j) => a[i + j] === w)) return true;
  return false;
}

export function keywordProblems(): string[] {
  const p: string[] = [];
  const seen = new Set<string>();
  for (const k of KEYWORDS) {
    const id = `${k.group}|${k.match}|${k.text}`;
    if (seen.has(id)) p.push(`keyword ${k.text} (${k.match}) twice in ${k.group}`);
    seen.add(id);
    if (!AD_GROUPS.some((g) => g.id === k.group)) p.push(`keyword ${k.text}: no ad group ${k.group}`);
    for (const n of NEGATIVES) if (containsPhrase(k.text, n.text)) p.push(`negative «${n.text}» blocks the keyword «${k.text}»`);
  }
  const negSeen = new Set<string>();
  for (const n of NEGATIVES) { if (negSeen.has(n.text)) p.push(`negative «${n.text}» twice`); negSeen.add(n.text); }
  return p;
}

/* ------------------------------------------------------------------------------------------------ budget */

export function budgetProblems(): string[] {
  const p: string[] = [];
  for (const phase of ['weeks 1-2', 'weeks 3-4', 'month 2'] as const) {
    const sum = BUDGET_PLAN.filter((b) => b.phase === phase).reduce((a, b) => a + b.share, 0);
    if (Math.abs(sum - 1) > 1e-9) p.push(`budget ${phase}: shares sum to ${(sum * 100).toFixed(1)}%`);
  }
  const dailyOf = (phase: string, withReserve: boolean) => BUDGET_PLAN.filter((b) => b.phase === phase && (withReserve || b.platform !== 'reserve')).reduce((a, b) => a + daily(b.share), 0);
  // month 1: 14 days of weeks 1–2, the rest of the month at weeks 3–4 — even with every reserve spent
  const month1 = 14 * dailyOf('weeks 1-2', true) + (BUDGET.daysPerMonth - 14) * dailyOf('weeks 3-4', true);
  const month2 = BUDGET.daysPerMonth * dailyOf('month 2', true);
  if (month1 > BUDGET.ceiling) p.push(`budget month 1 projects ${Math.round(month1)} EGP > ${BUDGET.ceiling}`);
  if (month2 > BUDGET.ceiling) p.push(`budget month 2 projects ${Math.round(month2)} EGP > ${BUDGET.ceiling}`);
  if (BUDGET.planned >= BUDGET.ceiling) p.push('the planned spend must stay under the ceiling');
  return p;
}

export function projectedSpend(): { month1: number; month2: number } {
  const dailyOf = (phase: string) => BUDGET_PLAN.filter((b) => b.phase === phase).reduce((a, b) => a + daily(b.share), 0);
  return { month1: Math.round(14 * dailyOf('weeks 1-2') + (BUDGET.daysPerMonth - 14) * dailyOf('weeks 3-4')), month2: Math.round(BUDGET.daysPerMonth * dailyOf('month 2')) };
}

/* ------------------------------------------------------------------------------------------------ CSVs */

export function csvProblems(): string[] {
  const p: string[] = [];
  for (const [name, header] of Object.entries(CSV_HEADERS)) {
    const path = resolve(ROOT, 'docs/campaigns', name);
    if (!existsSync(path)) { p.push(`docs/campaigns/${name} is missing`); continue; }
    let rows: string[][];
    try { rows = parseCsv(readFileSync(path, 'utf8')); } catch (e) { p.push(`docs/campaigns/${name}: ${(e as Error).message}`); continue; }
    if (rows[0]?.join(',') !== header.join(',')) p.push(`docs/campaigns/${name}: header ${rows[0]?.join(',')}`);
    rows.slice(1).forEach((r, i) => { if (r.length !== header.length) p.push(`docs/campaigns/${name} row ${i + 2}: ${r.length} cells, want ${header.length}`); });
    if (rows.length < 2) p.push(`docs/campaigns/${name}: no rows`);
  }
  for (const d of differences()) p.push(`${d} differs from what scripts/campaign/docs.ts generates`);
  return p;
}

/* ------------------------------------------------------------------------------------------------ the rendered kit */

/** `--concept <name>[,<name>…]`: the kit check of those concepts' files only (concepts added to a released kit, zip.ts --concept). */
export function kitProblems(concept?: string): string[] {
  const p: string[] = [];
  const path = resolve(KIT, 'manifest.json');
  if (!existsSync(path)) return ['.tmp/campaign/kit/manifest.json is missing (run scripts/campaign/run.sh)'];
  const rows = JSON.parse(readFileSync(path, 'utf8')) as { file: string; kind: string; checks: string; audio: string; music: string }[];
  const byFile = new Map(rows.map((r) => [r.file, r]));
  const only = concept ? concept.split(',') : [];
  for (const r of parseCsv(csvFiles().get('creatives.csv')!).slice(1).filter((x) => !only.length || only.includes(x[2]!))) {
    const f = r[0]!;
    const m = byFile.get(f);
    if (!m) p.push(`kit: ${f} was not rendered`);
    else if (m.checks !== 'ok') p.push(`kit: ${f}: ${m.checks}`);
    else if (m.kind === 'video' && (m.audio !== 'aac' || !m.music || m.music.startsWith('PLACEHOLDER'))) p.push(`kit: ${f}: no licensed music bed (${m.music || 'none'})`);
    else if (!existsSync(resolve(KIT, f))) p.push(`kit: ${f} is in the manifest but not on disk`);
  }
  return p;
}

export function allProblems(kit: boolean, concept?: string): string[] {
  return [
    ...lengthProblems(), ...languageProblems(), ...claimsFile(), ...storyboardProblems(), ...tourDeckProblems(), ...tourStoryboardProblems(), ...musicProblems(kit), ...utmProblems(),
    ...keywordProblems(), ...budgetProblems(), ...csvProblems(), ...(kit ? kitProblems(concept) : []),
  ];
}

function main(): void {
  const kit = process.argv.includes('--kit');
  const ci = process.argv.indexOf('--concept');
  const concept = ci >= 0 ? process.argv[ci + 1] : undefined;
  for (const n of concept?.split(',') ?? []) if (!CONCEPTS.some((c) => c.name === n)) throw new Error(`--concept ${n}: no such concept (${CONCEPTS.map((c) => c.name).join(', ')})`);
  const p = allProblems(kit, concept);
  const counts = { rsa: AD_GROUPS.length, headlines: AD_GROUPS.reduce((a, g) => a + g.headlines.length, 0), keywords: KEYWORDS.length, negatives: NEGATIVES.length, metaAds: META_ADS.length, tiktokAds: TIKTOK_ADS.length, urls: urlTable().length };
  const spend = projectedSpend();
  console.log(`checked: ${counts.rsa} RSAs (${counts.headlines} headlines), ${counts.keywords} keywords, ${counts.negatives} negatives, ${counts.metaAds} Meta ads, ${counts.tiktokAds} TikTok ads, ${counts.urls} URLs; projected spend month 1 ${spend.month1} EGP, month 2 ${spend.month2} EGP (ceiling ${BUDGET.ceiling})${kit ? `; the kit manifest${concept ? ` (${concept})` : ''}` : ''}`);
  if (p.length) { console.error(`${p.length} problem(s):\n  ${p.join('\n  ')}`); process.exit(1); }
  console.log('all campaign checks pass');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts/campaign/check.ts')) main();
