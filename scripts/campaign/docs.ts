/**
 * Writes the kit's tables from copy.ts / kit.ts: docs/campaigns/*.csv (UTF-8 with a BOM, so Excel opens the Arabic
 * right; RFC 4180 quoting, LF rows), the generated blocks of docs/CAMPAIGNS.md (between `<!-- gen:<name> -->` and
 * `<!-- /gen:<name> -->`) and, Phase 11, the music's licence record scripts/campaign/music/LICENSES.md (from
 * music/tracks.json). `--check` writes nothing and exits 1 when a file differs (scripts/test/campaign.spec.ts runs the
 * same comparison).
 *
 *   npx tsx scripts/campaign/docs.ts [--check]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import {
  AD_GROUPS, AUDIENCE_LIST, BUDGET, BUDGET_PLAN, GOOGLE_ASSETS, KEYWORDS, MACROS, META_ADS, META_COPY, META_LIVE_COPY, MONTH, NEGATIVES, RSA_LIMITS,
  SITE, TIKTOK_ADS, adName, campaignName, daily, landing, metaPath, urlTable, utmUrl,
} from './copy.js';
import { CONCEPTS, CUTS, ROOT, STATIC_FORMATS, VIDEO_FORMATS, videoConcepts } from './kit.js';
import { AD_BEDS, MUSIC_SRC, licensesMd, musicRecord } from './music.js';

export const len = (s: string) => [...s].length;

export function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // a BOM so Excel reads UTF-8; LF rows (the repository stores text with LF: core.autocrlf=input)
  return `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')}\n`;
}

/** RFC 4180: quoted cells with "" escapes, CRLF or LF rows; the BOM dropped. Throws on a broken quote. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += ch;
    } else if (ch === '"') {
      if (cell !== '') throw new Error(`a quote inside an unquoted cell (row ${rows.length + 1})`);
      q = true;
    } else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (q) throw new Error('an unterminated quote');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const DIR = resolve(ROOT, 'docs/campaigns');
const MD = resolve(ROOT, 'docs/CAMPAIGNS.md');
const LICENSES = resolve(MUSIC_SRC, 'LICENSES.md');

/* ------------------------------------------------------------------------------------------------ the CSVs */

export const CSV_HEADERS: Record<string, string[]> = {
  'meta-ads.csv': ['ad_name', 'campaign', 'phase', 'concept', 'lang', 'kind', 'cta_button', 'primary_text', 'primary_chars', 'headline', 'headline_chars', 'description', 'description_chars', 'assets', 'final_url'],
  'google-rsa.csv': ['campaign', 'ad_group', 'lang', 'final_url_path', 'field', 'n', 'text', 'chars', 'limit'],
  'google-assets.csv': ['kind', 'lang', 'text', 'chars', 'limit', 'line1', 'line1_chars', 'line2', 'line2_chars', 'final_url_path'],
  'google-keywords.csv': ['campaign', 'ad_group', 'lang', 'keyword', 'match_type', 'editor_format', 'colloquial', 'final_url_path'],
  'google-negatives.csv': ['level', 'list', 'keyword', 'match_type', 'editor_format', 'reason'],
  'tiktok-ads.csv': ['ad_name', 'campaign', 'phase', 'concept', 'lang', 'ad_text', 'chars', 'limit', 'cta_button', 'display_name', 'asset', 'final_url'],
  'audiences.csv': ['id', 'platform', 'type', 'name', 'definition', 'start', 'used_by'],
  'utm-urls.csv': ['platform', 'campaign', 'ad_or_ad_group', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'final_url'],
  'budget-plan.csv': ['phase', 'platform', 'campaign', 'objective', 'optimizes_for', 'share_pct', 'monthly_egp', 'daily_egp', 'notes'],
  'creatives.csv': ['file', 'kind', 'concept', 'lang', 'format', 'seconds', 'platforms', 'use', 'landing'],
};

function editor(text: string, match: string): string {
  return match === 'exact' ? `[${text}]` : match === 'phrase' ? `"${text}"` : text;
}

export function csvFiles(): Map<string, string> {
  const out = new Map<string, string>();
  const urls = new Map(urlTable().map((u) => [`${u.platform}|${u.adOrGroup}|${u.campaign}`, u.url]));

  out.set('meta-ads.csv', toCsv(CSV_HEADERS['meta-ads.csv']!, META_ADS.map((a) => {
    const c = META_COPY[a.copy][a.lang];
    return [a.name, a.campaign, a.phase, a.concept, a.lang, a.kind, a.cta, c.primary, len(c.primary), c.headline, len(c.headline), c.description, len(c.description), a.assets.join(' '), urls.get(`meta|${a.name}|${a.campaign}`)];
  })));

  const rsa: unknown[][] = [];
  for (const g of AD_GROUPS) {
    const campaign = campaignName('leads', g.id === 'brand' ? 'brand' : 'intent');
    g.headlines.forEach((h, i) => rsa.push([campaign, g.id, g.lang, g.path, 'headline', i + 1, h, len(h), RSA_LIMITS.headline]));
    g.descriptions.forEach((d, i) => rsa.push([campaign, g.id, g.lang, g.path, 'description', i + 1, d, len(d), RSA_LIMITS.description]));
    g.paths.forEach((p, i) => rsa.push([campaign, g.id, g.lang, g.path, `path${i + 1}`, i + 1, p, len(p), RSA_LIMITS.path]));
  }
  out.set('google-rsa.csv', toCsv(CSV_HEADERS['google-rsa.csv']!, rsa));

  out.set('google-assets.csv', toCsv(CSV_HEADERS['google-assets.csv']!, GOOGLE_ASSETS.map((a) => {
    return [a.kind, a.lang, a.text, len(a.text), a.limit, a.line1 ?? '', a.line1 ? len(a.line1) : '', a.line2 ?? '', a.line2 ? len(a.line2) : '', a.path ?? ''];
  })));

  const groupPath = new Map(AD_GROUPS.map((g) => [g.id, g.path]));
  const groupLang = new Map(AD_GROUPS.map((g) => [g.id, g.lang]));
  out.set('google-keywords.csv', toCsv(CSV_HEADERS['google-keywords.csv']!, KEYWORDS.map((k) => [
    campaignName('leads', k.group === 'brand' ? 'brand' : 'intent'), k.group, groupLang.get(k.group), k.text, k.match, editor(k.text, k.match), k.colloquial ? 'yes' : 'no', groupPath.get(k.group),
  ])));

  out.set('google-negatives.csv', toCsv(CSV_HEADERS['google-negatives.csv']!, NEGATIVES.map((n) => ['campaign (both search campaigns)', n.list, n.text, n.match, editor(n.text, n.match), n.reason])));

  out.set('tiktok-ads.csv', toCsv(CSV_HEADERS['tiktok-ads.csv']!, TIKTOK_ADS.map((t) => [t.name, t.campaign, t.phase, t.concept, t.lang, t.text, len(t.text), 100, t.cta, 'ECMS Pro', t.asset, urls.get(`tiktok|${t.name}|${t.campaign}`)])));

  out.set('audiences.csv', toCsv(CSV_HEADERS['audiences.csv']!, AUDIENCE_LIST.map((a) => [a.id, a.platform, a.type, a.name, a.definition, a.start, a.usedBy])));

  out.set('utm-urls.csv', toCsv(CSV_HEADERS['utm-urls.csv']!, urlTable().map((u) => [u.platform, u.campaign, u.adOrGroup, u.source, u.medium, u.campaign, u.content, u.term, u.url])));

  out.set('budget-plan.csv', toCsv(CSV_HEADERS['budget-plan.csv']!, BUDGET_PLAN.map((b) => [
    b.phase, b.platform, b.campaign, b.objective, b.optimizes, Math.round(b.share * 100), Math.round(BUDGET.planned * b.share), b.platform === 'reserve' ? 0 : daily(b.share), b.notes,
  ])));

  // the creative list (what render.ts makes; the manifest adds the measured sizes)
  const creatives: unknown[][] = [];
  for (const c of CONCEPTS) for (const lang of ['ar', 'en'] as const) for (const f of STATIC_FORMATS) {
    creatives.push([`images/${c.name}/${c.name}_${lang}_${f.id}.png`, 'image', c.name, lang, `${f.w}x${f.h}`, '', f.platforms.join(' '), f.use, landing(c.id, lang)]);
  }
  for (const lang of ['ar', 'en'] as const) for (const id of videoConcepts(lang)) {
    const c = CONCEPTS.find((x) => x.id === id)!;
    for (const f of VIDEO_FORMATS) creatives.push([`videos/${c.name}/${c.name}_${lang}_${f.id}.mp4`, 'video', c.name, lang, `${f.w}x${f.h}`, f.seconds, f.platforms.join(' '), f.use, landing(c.id, lang)]);
  }
  creatives.push(['logos/ecms-pro_logo_1200x1200.png', 'logo', 'logo', '', '1200x1200', '', 'google', 'Google business logo (1:1)', '']);
  creatives.push(['logos/ecms-pro_logo_1200x300.png', 'logo', 'logo', '', '1200x300', '', 'google', 'Google business logo (4:1)', '']);
  out.set('creatives.csv', toCsv(CSV_HEADERS['creatives.csv']!, creatives));
  return out;
}

/* ------------------------------------------------------------------------------------------------ the generated blocks of CAMPAIGNS.md */

const mdCell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const table = (header: string[], rows: unknown[][]) => [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`)].join('\n');

/** The concepts whose live Meta ads CAMPAIGNS.md §13.5–13.6 prints (a `gen:meta-live-<id>` block each). */
export const LIVE_CONCEPTS = ['books', 'accounting', 'camera', 'start'] as const;

/**
 * One concept's live Meta ads (§13.2's pattern): the video ad (1:1 15 s in the feeds, 9:16 15 s in Stories / Reels,
 * text 1) and the image ad (4:5 in the feeds, 9:16 in Stories / Reels, text 2), their names (= utm_content), the four
 * Arabic files, the final URLs in the leads campaign that runs now, and the copy in both languages.
 */
export function metaLiveBlock(id: (typeof LIVE_CONCEPTS)[number]): string {
  const live = META_LIVE_COPY[id];
  if (!live) throw new Error(`META_LIVE_COPY has no ${id}`);
  const c = CONCEPTS.find((x) => x.id === id)!;
  const quote = (t: string) => t.split('\n').map((x) => (x ? `> ${x}` : '>')).join('\n');
  const path = landing(id, 'ar');
  const url = (content: string) => utmUrl(path, { source: 'facebook', medium: 'paid_social', campaign: campaignName('leads', 'owners'), content });
  const video = adName(id, 'v15', 'ar');
  const image = adName(id, 'img', 'ar');
  return [
    table(['Ad (= utm_content)', 'Kind', 'Feeds', 'Stories / Reels', 'Copy', 'Final URL'], [
      [video, 'video ad', `${c.name}_ar_1080x1080_15s.mp4`, `${c.name}_ar_1080x1920_15s.mp4`, 'text 1, headline 1, description 1', url(video)],
      [image, 'image ad', `${c.name}_ar_1080x1350.png`, `${c.name}_ar_1080x1920.png`, 'text 2, headline 2, description 2', url(image)],
    ]),
    '',
    `CTA «Sign up» (SIGN_UP), display link \`${new URL(SITE).host}\`, landing \`${path}\` (\`${landing(id, 'en')}\` for the English copy).`,
    ...(['ar', 'en'] as const).flatMap((l) => [
      '',
      `**${l === 'ar' ? 'Arabic' : 'English'}** — text 1 (the video ad), headline «${live[l].headline1}», description «${live[l].description1}»:`,
      '',
      quote(live[l].text1),
      '',
      `Text 2 (the image ad), headline «${live[l].headline2}», description «${live[l].description2}»:`,
      '',
      quote(live[l].text2),
    ]),
  ].join('\n');
}

export function mdBlocks(): Map<string, string> {
  const b = new Map<string, string>();
  b.set('meta-copy', table(['Concept', 'Lang', 'Headline', 'Primary text', 'Description', 'Landing'], CONCEPTS.flatMap((c) => (['ar', 'en'] as const).map((l) => {
    const m = META_COPY[c.id][l];
    return [c.title, l.toUpperCase(), m.headline, m.primary, m.description, landing(c.id, l)];
  })).concat((['ar', 'en'] as const).map((l) => ['Retargeting', l.toUpperCase(), META_COPY.retarget[l].headline, META_COPY.retarget[l].primary, META_COPY.retarget[l].description, l === 'ar' ? '/pricing' : '/en/pricing']))));
  b.set('meta-ads', table(['Ad name (= utm_content)', 'Campaign', 'Phase', 'Copy', 'CTA', 'Assets (feed first)', 'Landing'], META_ADS.map((a) => [a.name, a.campaign, a.phase, `${a.copy} (${a.lang})`, a.cta, a.assets.join(', '), a.cta === 'Send WhatsApp message' ? 'WhatsApp +20 11 25353363' : metaPath(a)])));
  b.set('rsa', table(['Ad group', 'Lang', 'Landing', 'Display path', 'Headlines (≤ 30)', 'Longest', 'Descriptions (≤ 90)', 'Longest'], AD_GROUPS.map((g) => [
    g.id, g.lang, g.path, g.paths.filter(Boolean).join(' / '), g.headlines.length, Math.max(...g.headlines.map(len)), g.descriptions.length, Math.max(...g.descriptions.map(len)),
  ])));
  b.set('rsa-sample', AD_GROUPS.filter((g) => g.id === 'software' || g.id === 'en-software').map((g) => [
    `**${g.id}** (${g.path})`,
    '',
    table(['#', 'Headline', 'Chars'], g.headlines.map((h, i) => [i + 1, h, len(h)])),
    '',
    table(['#', 'Description', 'Chars'], g.descriptions.map((d, i) => [i + 1, d, len(d)])),
  ].join('\n')).join('\n\n'));
  const groups = [...new Set(KEYWORDS.map((k) => k.group))];
  b.set('keywords', table(['Ad group', 'Landing', 'Keywords', 'Exact / phrase', 'Colloquial', 'Examples'], groups.map((g) => {
    const ks = KEYWORDS.filter((k) => k.group === g);
    return [g, AD_GROUPS.find((x) => x.id === g)!.path, ks.length, `${ks.filter((k) => k.match === 'exact').length} / ${ks.filter((k) => k.match === 'phrase').length}`, ks.filter((k) => k.colloquial).length, ks.slice(0, 4).map((k) => editor(k.text, k.match)).join(', ')];
  })));
  const lists = [...new Set(NEGATIVES.map((n) => n.list))];
  b.set('negatives', table(['List', 'Why', 'Keywords (phrase match)'], lists.map((l) => {
    const ns = NEGATIVES.filter((n) => n.list === l);
    return [l, ns[0]!.reason, ns.map((n) => n.text).join('، ')];
  })));
  b.set('tiktok', table(['Ad name', 'Campaign', 'Phase', 'Ad text (≤ 100)', 'Chars', 'Video'], TIKTOK_ADS.map((t) => [t.name, t.campaign, t.phase, t.text, len(t.text), t.asset])));
  b.set('budget', table(['Phase', 'Platform', 'Campaign', 'Optimizes for', 'Share', 'Monthly EGP (of 14,000)', 'Daily EGP'], BUDGET_PLAN.map((x) => [
    x.phase, x.platform, x.campaign, x.optimizes, `${Math.round(x.share * 100)}%`, Math.round(BUDGET.planned * x.share).toLocaleString('en-US'), x.platform === 'reserve' ? '—' : daily(x.share),
  ])));
  b.set('audiences', table(['Id', 'Platform', 'Type', 'Audience', 'Definition', 'From'], AUDIENCE_LIST.map((a) => [a.id, a.platform, a.type, a.name, a.definition, a.start])));
  b.set('macros', table(['Platform', 'Where', 'Paste', 'Notes'], Object.entries(MACROS).map(([k, m]) => [k, m.field, `\`${m.value}\``, m.notes])));
  b.set('urls', table(['Platform', 'Ad / ad group', 'Final URL'], urlTable().filter((u) => u.campaign.endsWith(MONTH)).map((u) => [u.platform, u.adOrGroup, u.url])));
  b.set('creatives', table(['Format', 'Size', 'Ratio', 'Platforms', 'Use'], [
    ...STATIC_FORMATS.map((f) => [`image ${f.id}`, `${f.w} × ${f.h}`, f.ratio, f.platforms.join(', '), f.use]),
    ...VIDEO_FORMATS.map((f) => [`video ${f.id}`, `${f.w} × ${f.h}, ${f.seconds} s`, f.ratio, f.platforms.join(', '), f.use]),
  ]));
  const rec = musicRecord();
  b.set('music', table(['Role', 'Track', 'Artist', 'Library', 'Concepts (start offset, s)', 'Length', 'Downloaded'], rec.tracks.map((t) => [
    t.role, `«${t.title}»`, t.artist, `${rec.library.name} #${t.id}`,
    t.role === 'tour' ? 'the tour (docs/design/copy/tour.md)' : Object.entries(AD_BEDS).filter(([, x]) => x.role === t.role).map(([c, x]) => `${c} (${t.offsets[x.slot]})`).join(', '),
    `${Math.floor(t.seconds / 60)}:${String(Math.round(t.seconds % 60)).padStart(2, '0')}`, t.downloaded,
  ])));
  // 2026-10-29: §13.5 — the live ads of «الكتب والمذكرات»: text 1 (the video ad) and text 2 (the image ad), each with its
  // headline and description, the landing with its UTM and the four files to upload (check.ts lints every word);
  // §13.6 — the same for «الحسابات», «مسح بالكاميرا» and «ابدأ مركزك خطوة بخطوة»
  for (const id of LIVE_CONCEPTS) b.set(`meta-live-${id}`, metaLiveBlock(id));
  b.set('storyboards', table(['Concept', 'Lang', 'Cut', 'Scenes (seconds: what shows · caption)'], CUTS.flatMap((c) => c.langs.map((l) => [
    CONCEPTS.find((x) => x.id === c.concept)!.name, l, `${c.seconds} s`,
    c.scenes.map((s) => (s.kind === 'hook' ? `${s.dur}: «${s.title[l]}»` : s.kind === 'end' ? `${s.dur}: end card${s.price ? ' + price' : ''}` : `${s.dur}: ${s.pic.src.replace('clip:', 'clip ')} · ${s.caps.map((cp) => `«${cp.text[l]}»`).join(' ')}`)).join(' → '),
  ]))));
  return b;
}

export function renderMd(md: string): string {
  let out = md;
  for (const [name, body] of mdBlocks()) {
    const re = new RegExp(`(<!-- gen:${name} -->)[\\s\\S]*?(<!-- /gen:${name} -->)`);
    if (!re.test(out)) throw new Error(`docs/CAMPAIGNS.md has no block gen:${name}`);
    out = out.replace(re, `$1\n${body.replace(/\$/g, '$$$$')}\n$2`);
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------ main */

export function differences(): string[] {
  const diffs: string[] = [];
  for (const [name, text] of csvFiles()) {
    const p = resolve(DIR, name);
    if (!existsSync(p) || readFileSync(p, 'utf8') !== text) diffs.push(relative(ROOT, p));
  }
  if (!existsSync(LICENSES) || readFileSync(LICENSES, 'utf8') !== licensesMd()) diffs.push(relative(ROOT, LICENSES));
  if (!existsSync(MD)) diffs.push('docs/CAMPAIGNS.md (missing)');
  else {
    const md = readFileSync(MD, 'utf8');
    if (renderMd(md) !== md) diffs.push('docs/CAMPAIGNS.md (generated blocks)');
  }
  return diffs;
}

function main(): void {
  if (process.argv.includes('--check')) {
    const d = differences();
    if (d.length) { console.error(`out of date (run npx tsx scripts/campaign/docs.ts):\n  ${d.join('\n  ')}`); process.exit(1); }
    console.log('docs/campaigns/*.csv and docs/CAMPAIGNS.md are up to date');
    return;
  }
  mkdirSync(DIR, { recursive: true });
  for (const [name, text] of csvFiles()) writeFileSync(resolve(DIR, name), text);
  writeFileSync(LICENSES, licensesMd());
  if (existsSync(MD)) writeFileSync(MD, renderMd(readFileSync(MD, 'utf8')));
  console.log(`wrote ${csvFiles().size} CSVs in ${relative(ROOT, DIR)}, ${relative(ROOT, LICENSES)}${existsSync(MD) ? ' and the blocks of docs/CAMPAIGNS.md' : ''}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts/campaign/docs.ts')) main();
