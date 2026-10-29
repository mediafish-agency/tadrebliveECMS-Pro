/**
 * From captures to the seed's media (docs/SHOWCASE.md «prepare», docs/PHASE7-PLAN.md §C.5, §D):
 *
 *  1. every shot PNG (.tmp/showcase/shots/<view>/index.json) and every clip poster goes through the console's own
 *     preparation — apps/web/src/app/shared/site-editor/image-prepare.ts `prepareMedia()`, bundled with esbuild and run
 *     in Google Chrome — so the files are exactly what an upload in the console would send: the original (≤ 2560 px,
 *     WebP), the WebP variants w640 / w1280 / w1920 and the 1200 × 630 JPEG Open Graph crop;
 *  2. every clip MP4 (.tmp/showcase/clips/encoded.json) goes through the API's `checkMediaVideo()` (its blanked bytes
 *     are the file shipped): a silent loop of at most MEDIA_LIMITS.video.loopMaxDurationMs;
 *  3. each file is written once as `<sha256>.<ext>` to .tmp/showcase/out/ (files no item names any more are removed);
 *  4. each item's ADDRESS comes from the API's own checks (`checkMediaImage(original).bytes` / `checkMediaVideo(mp4)
 *     .bytes`, sha256), and `apps/api/src/cms/seed/media/manifest.ts` is written sorted by key, then validated with
 *     `seedManifestProblems()` (any problem: exit 1);
 *  5. .tmp/showcase/contact-sheet.html shows everything for a review.
 *
 *   npx tsx scripts/showcase/prepare.ts
 *   npx tsx scripts/showcase/prepare.ts --merge [--base-out <dir>] [--tour <dir>]
 *
 * --merge (a run of a few new or refreshed shots, docs/SHOWCASE.md §5): the committed manifest is the base — every item
 * this run did not capture is KEPT as it is (its address, files, alt and capture), its files copied into out/ from the
 * base generation's directory (`--base-out`, else SHOWCASE_BASE_OUT, else ~/ecms-wt/s-p7d/.tmp/showcase/out) and checked
 * against the manifest; the items of this run (new keys, or the same keys captured again) replace theirs. So a release
 * ships only the new files (scripts/media-ship.sh copies by checksum) and cms-sync creates only the new items. The
 * contact sheet lists this run's items first.
 *
 * --tour <dir> (Phase 11, docs/PHASE11-PLAN.md «M1»; K's scripts/campaign/tour.ts writes .tmp/campaign/tour/site/): the
 * product tour for the site — `tour-ar.mp4`, `tour-en.mp4`, `tour-ar-poster.jpg`, `tour-en-poster.jpg` — becomes the items
 * `tour.ar` / `tour.en` (kind video, `playback: 'click'`, `audio: true` with its music track; checkMediaVideo: H.264,
 * at most ONE AAC `mp4a` track, ≤ MEDIA_LIMITS.video.maxDurationMs and maxBytes) and their posters `tour.ar.poster` /
 * `tour.en.poster` (pictures through prepareMedia(), like every other). It combines with --merge (the tour items of this
 * run replace the base's) and needs no shots: without .tmp/showcase/seed.json its provenance is git HEAD and today.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { relative, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, type Page } from '@playwright/test';
import { MEDIA_LIMITS } from '@ecms/shared';
import { checkMediaImage } from '../../apps/api/src/core/media/image.js';
import { checkMediaVideo } from '../../apps/api/src/core/media/video.js';
import { SEED_MEDIA_FILE_FIELDS, seedManifestProblems, type SeedMediaFile, type SeedMediaItem, type SeedMediaView } from '../../apps/api/src/cms/seed/media/types.js';
import { SEED_MEDIA } from '../../apps/api/src/cms/seed/media/manifest.js';
import { mediaKey } from '../../e2e/showcase/shots.js';
import { OUT, ROOT, readFacts, type SeedFacts } from '../../e2e/showcase/lib/world.js';

const FILES = resolve(OUT, 'out');
const MANIFEST = resolve(ROOT, 'apps/api/src/cms/seed/media/manifest.ts');
const VIEWS: readonly SeedMediaView[] = ['ar-desk', 'en-desk', 'ar-phone', 'en-phone'];
const argv = process.argv.slice(2);
const MERGE = argv.includes('--merge');
const at = argv.indexOf('--base-out');
const BASE_OUT = at >= 0 ? resolve(argv[at + 1]!) : resolve(process.env['SHOWCASE_BASE_OUT'] ?? resolve(homedir(), 'ecms-wt/s-p7d/.tmp/showcase/out'));
const tourAt = argv.indexOf('--tour');
if (tourAt >= 0 && (!argv[tourAt + 1] || argv[tourAt + 1]!.startsWith('--'))) throw new Error('--tour takes the directory of the tour\'s site files');
/** Phase 11: the directory of the tour's site files (--tour), or null */
const TOUR = tourAt >= 0 ? resolve(argv[tourAt + 1]!) : null;
/** the committed manifest, read before this run writes a new one (--merge's base) */
const BASE: readonly SeedMediaItem[] = [...SEED_MEDIA];

interface ShotRecord { key: string; view: SeedMediaView; file: string; alt: { ar: string; en: string } }
interface ClipEntry { name: string; device: 'desk' | 'phone'; alt: { ar: string; en: string } }
interface Prepared { field: 'original' | 'w640' | 'w1280' | 'w1920' | 'og'; type: string; width: number; height: number; b64: string }

/** Phase 11: the tour's two languages, and each one's alt text (what the video shows; its poster says the same). */
const TOUR_LANGS = ['ar', 'en'] as const;
const TOUR_ALT: Record<(typeof TOUR_LANGS)[number], { ar: string; en: string }> = {
  ar: { ar: 'جولة في ECMS Pro تعرض أقسام النظام واحدًا تلو الآخر، بشرح مكتوب بالعربية', en: 'A tour of ECMS Pro, section by section, with Arabic captions' },
  en: { ar: 'جولة في ECMS Pro تعرض أقسام النظام واحدًا تلو الآخر، بشرح مكتوب بالإنجليزية', en: 'A tour of ECMS Pro, section by section, with English captions' },
};

const sha256 = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');
const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'video/mp4': 'mp4' };

/** Write a file content-addressed (once) and describe it for the manifest. */
function store(field: SeedMediaFile['field'], bytes: Buffer, type: string): SeedMediaFile {
  const sha = sha256(bytes);
  const file = `${sha}.${EXT[type] ?? 'bin'}`;
  const path = resolve(FILES, file);
  if (!existsSync(path)) writeFileSync(path, bytes);
  return { field, file, sha256: sha, bytes: bytes.length };
}

/** The console's image-prepare.ts as one browser script (window.ShowcasePrepare.prepareMedia). */
async function preparer(): Promise<string> {
  const r = await build({
    entryPoints: [resolve(ROOT, 'apps/web/src/app/shared/site-editor/image-prepare.ts')], bundle: true, format: 'iife',
    globalName: 'ShowcasePrepare', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent', legalComments: 'none',
  });
  return r.outputFiles[0]!.text;
}

/**
 * The page side of prepareImage, as plain text added to the bundle (a function written here would be rewritten by the
 * TypeScript loader with helpers the page does not have).
 */
const RUNNER = `
window.ShowcasePrepareRun = async function (b64, type) {
  var bytes = Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); });
  var m = await window.ShowcasePrepare.prepareMedia(new Blob([bytes], { type: type || 'image/png' }), null, document);
  async function enc(blob) {
    var buf = new Uint8Array(await blob.arrayBuffer()), s = '';
    for (var i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }
  var out = [{ field: 'original', type: m.original.blob.type, width: m.original.width, height: m.original.height, b64: await enc(m.original.blob) }];
  for (var j = 0; j < m.variants.length; j++) {
    var v = m.variants[j];
    out.push({ field: 'w' + v.width, type: v.blob.type, width: v.width, height: v.height, b64: await enc(v.blob) });
  }
  out.push({ field: 'og', type: m.og.blob.type, width: m.og.width, height: m.og.height, b64: await enc(m.og.blob) });
  return out;
};`;

/** prepareMedia() of a PNG (or a JPEG: the tour's posters), in Chrome: every file it makes, as the console's upload would send them. */
async function prepareImage(page: Page, picture: Buffer, type: 'image/png' | 'image/jpeg' = 'image/png'): Promise<Prepared[]> {
  return page.evaluate('window.ShowcasePrepareRun(' + JSON.stringify(picture.toString('base64')) + ', ' + JSON.stringify(type) + ')') as Promise<Prepared[]>;
}

function imageItem(key: string, prepared: Prepared[], alt: { ar: string; en: string }, capture: SeedMediaItem['capture']): SeedMediaItem {
  const original = prepared.find((p) => p.field === 'original')!;
  const originalBytes = Buffer.from(original.b64, 'base64');
  const check = checkMediaImage(originalBytes);
  if (!check.ok) throw new Error(`${key}: the API refuses the original (${check.reason})`);
  // the seed's files are the fields the manifest knows (SEED_MEDIA_FILE_FIELDS): SEO-B's `w320` (the center builder's
  // thumbnails, MEDIA_LIMITS.variantWidths) is not one of them yet, so a seed item keeps w640 / w1280 / w1920 as before
  const known = new Set<string>(SEED_MEDIA_FILE_FIELDS);
  const files = prepared.filter((p) => known.has(p.field)).map((p) => store(p.field, Buffer.from(p.b64, 'base64'), p.type));
  return { key, kind: 'image', sha256: sha256(check.bytes), width: original.width, height: original.height, alt, files, capture };
}

/**
 * Phase 11: the tour's items from its site files (`--tour <dir>`): per language the poster (a picture, through
 * prepareMedia() like every other) and the video — checkMediaVideo's blanked bytes, a click-to-play video with at most
 * its one AAC track, within MEDIA_LIMITS.video — linked to it by `posterKey`, as a clip is to its poster.
 */
async function tourItems(page: Page, dir: string, capture: (shot: string, view: SeedMediaView) => SeedMediaItem['capture']): Promise<SeedMediaItem[]> {
  const out: SeedMediaItem[] = [];
  for (const lang of TOUR_LANGS) {
    const mp4 = resolve(dir, `tour-${lang}.mp4`);
    const jpg = resolve(dir, `tour-${lang}-poster.jpg`);
    for (const f of [mp4, jpg]) if (!existsSync(f)) throw new Error(`--tour: ${f} is missing`);
    const key = `tour.${lang}`;
    const posterKey = `${key}.poster`;
    const view: SeedMediaView = `${lang}-desk`;
    const alt = TOUR_ALT[lang];
    const poster = readFileSync(jpg);
    if (poster.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Error(`${posterKey}: ${jpg} is not a JPEG`);
    out.push(imageItem(posterKey, await prepareImage(page, poster, 'image/jpeg'), alt, capture('tour', view)));
    // one buffer of the file and one of its blanked copy (≤ MEDIA_LIMITS.video.maxBytes each)
    const check = checkMediaVideo(readFileSync(mp4));
    if (!check.ok) throw new Error(`${key}: the API refuses it (${check.reason}; H.264 with its index first, at most one AAC track, ≤ ${MEDIA_LIMITS.video.maxDurationMs / 1000} s, ≤ ${MEDIA_LIMITS.video.maxBytes / 1048576} MiB)`);
    if (!check.video.audio) console.warn(`${key}: no audio track — the tour plays without its music`);
    const file = store('video', check.bytes, 'video/mp4');
    out.push({
      key, kind: 'video', sha256: sha256(check.bytes), width: check.video.width, height: check.video.height, durationMs: check.video.durationMs,
      playback: 'click', ...(check.video.audio ? { audio: true as const } : {}), posterKey, alt, files: [file], capture: capture('tour', view),
    });
    console.log(`${key}: ${check.video.width}×${check.video.height}, ${(check.video.durationMs / 1000).toFixed(1)} s, ${(file.bytes / 1048576).toFixed(1)} MiB, ${check.video.codec}${check.video.audio ? ' + AAC' : ', silent'}`);
  }
  return out;
}

/** The provenance of a run without the showcase seed (a --tour run alone): git HEAD and today in Cairo. */
function factsWithoutSeed(): Pick<SeedFacts, 'commit' | 'anchor'> {
  const commit = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', '--short=7', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const anchor = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return { commit, anchor };
}

function ts(items: SeedMediaItem[]): string {
  const body = items.map((it) => `  ${JSON.stringify(it)},`).join('\n');
  return `/**
 * The seed's media manifest (docs/PHASE7-PLAN.md §C.5; the shapes are ./types.ts). GENERATED by the showcase pipeline
 * (scripts/showcase/prepare.ts, docs/SHOWCASE.md), sorted by key — do not edit by hand. The files it names are not in
 * git: scripts/media-ship.sh copies them to the server's media directory, and cli/cms-sync's media step imports them.
 * Items: ${items.length} (${items.filter((i) => i.kind === 'image').length} pictures, ${videoCounts(items)}), captured on «مركز النور التعليمي» (fictitious data).
 */
import type { SeedMediaItem } from './types.js';

export const SEED_MEDIA: readonly SeedMediaItem[] = [
${body}
];
`;
}

/** `11 clips` (the loops), plus `, 2 tour videos` when the manifest has the click-to-play tour (Phase 11). */
function videoCounts(items: readonly SeedMediaItem[]): string {
  const clips = items.filter((i) => i.kind === 'video' && i.playback !== 'click').length;
  const tour = items.filter((i) => i.kind === 'video' && i.playback === 'click').length;
  return `${clips} clips${tour ? `, ${tour} tour videos` : ''}`;
}

function contactSheet(items: SeedMediaItem[], fresh: ReadonlySet<string> = new Set()): string {
  const rel = (f: string) => relative(OUT, resolve(FILES, f));
  const thumb = (it: SeedMediaItem) => it.files.find((f) => f.field === 'w640') ?? it.files.find((f) => f.field === 'original')!;
  const byKey = new Map(items.map((i) => [i.key, i]));
  const groups = new Map<string, SeedMediaItem[]>();
  // --merge: this run's items first, in a section of their own
  if (fresh.size) groups.set(`this run (${fresh.size})`, items.filter((i) => fresh.has(i.key)));
  for (const it of items) {
    if (fresh.has(it.key)) continue;
    const g = it.key.split('.').slice(0, 2).join('.');
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(it);
  }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const card = (it: SeedMediaItem) => {
    const total = it.files.reduce((a, f) => a + f.bytes, 0);
    // a loop clip as the site shows it (muted, looping); the tour click-to-play with its sound
    const media = it.kind === 'video'
      ? `<video src="${rel(it.files[0]!.file)}" poster="${rel(thumb(byKey.get(it.posterKey!)!).file)}"${it.playback === 'click' ? '' : ' muted loop'} playsinline controls preload="none"></video>`
      : `<a href="${rel(it.files.find((f) => f.field === 'original')!.file)}"><img src="${rel(thumb(it).file)}" loading="lazy" alt="${esc(it.alt.en)}"></a>`;
    return `<figure>${media}<figcaption><b>${esc(it.key)}</b><span>${it.width}×${it.height}${it.durationMs ? ` · ${(it.durationMs / 1000).toFixed(1)} s` : ''}${it.playback === 'click' ? ` · click to play${it.audio ? ' · AAC' : ''}` : ''} · ${(total / 1024).toFixed(0)} KB</span>
<span dir="rtl">${esc(it.alt.ar)}</span><span>${esc(it.alt.en)}</span></figcaption></figure>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Showcase contact sheet</title><style>
:root{color-scheme:light dark;--bg:#f6f5f2;--fg:#1d1d1f;--mut:#6b6b70;--card:#fff;--line:#e3e1dc}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#eee;--mut:#9a9aa0;--card:#1e1e22;--line:#2c2c31}}
body{margin:0;padding:24px 16px;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,"Noto Sans Arabic",sans-serif}
h1{margin:0 0 4px;font-size:22px}h2{margin:28px 0 10px;font-size:16px;border-bottom:1px solid var(--line);padding-bottom:6px}
.meta{color:var(--mut);margin:0 0 12px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
figure{margin:0;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
img,video{display:block;width:100%;height:190px;object-fit:contain;background:#ddd}
figcaption{display:grid;gap:3px;padding:8px 10px 10px;font-size:12px}figcaption b{font-size:12.5px;word-break:break-all}figcaption span{color:var(--mut)}
</style></head><body><h1>ECMS Pro showcase — contact sheet</h1>
<p class="meta">${items.length} items · ${items.filter((i) => i.kind === 'image').length} pictures · ${videoCounts(items).replace(', ', ' · ')} · anchor ${esc(items[0]?.capture.anchor ?? '')} · commit ${esc(items[0]?.capture.commit ?? '')} · fictitious data («مركز النور التعليمي»)</p>
${[...groups.entries()].map(([g, list]) => `<h2>${esc(g)} (${list.length})</h2><div class="grid">${list.map(card).join('\n')}</div>`).join('\n')}
</body></html>`;
}

async function main(): Promise<void> {
  // the showcase seed's facts (the commit and the anchor of the captures); a --tour run alone may have none
  const seeded = existsSync(resolve(OUT, 'seed.json'));
  const hasCaptures = VIEWS.some((v) => existsSync(resolve(OUT, 'shots', v, 'index.json'))) || existsSync(resolve(OUT, 'clips', 'encoded.json'));
  const facts = seeded || hasCaptures || !TOUR ? readFacts() : factsWithoutSeed();
  mkdirSync(FILES, { recursive: true });
  const capture = (shot: string, view: SeedMediaView) => ({ shot, view, commit: facts.commit, anchor: facts.anchor });
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  await page.addScriptTag({ content: `${await preparer()}\n${RUNNER}` });
  const items: SeedMediaItem[] = [];

  for (const view of VIEWS) {
    const index = resolve(OUT, 'shots', view, 'index.json');
    if (!existsSync(index)) continue;
    const records = JSON.parse(readFileSync(index, 'utf8')) as ShotRecord[];
    for (const r of records) {
      const png = readFileSync(resolve(OUT, 'shots', view, r.file));
      items.push(imageItem(mediaKey(r.key, view), await prepareImage(page, png), r.alt, capture(r.key, view)));
    }
    console.log(`${view}: ${records.length} pictures`);
  }

  const encodedPath = resolve(OUT, 'clips', 'encoded.json');
  if (existsSync(encodedPath)) {
    const clips = JSON.parse(readFileSync(resolve(OUT, 'clips', 'index.json'), 'utf8')) as ClipEntry[];
    const encoded = new Set((JSON.parse(readFileSync(encodedPath, 'utf8')) as { name: string }[]).map((e) => e.name));
    for (const c of clips.filter((x) => encoded.has(x.name))) {
      const view: SeedMediaView = c.device === 'phone' ? 'ar-phone' : 'ar-desk';
      const posterKey = `clip.${c.name}.poster.${c.device}.ar`;
      const poster = readFileSync(resolve(OUT, 'clips', `${c.name}.poster.png`));
      items.push(imageItem(posterKey, await prepareImage(page, poster), c.alt, capture(`clip.${c.name}`, view)));
      const mp4 = readFileSync(resolve(OUT, 'clips', `${c.name}.mp4`));
      const check = checkMediaVideo(mp4);
      if (!check.ok) throw new Error(`clip ${c.name}: the API refuses it (${check.reason})`);
      if (check.video.audio) throw new Error(`clip ${c.name}: a loop has no audio track`);
      if (check.video.durationMs > MEDIA_LIMITS.video.loopMaxDurationMs) throw new Error(`clip ${c.name}: a loop runs ${MEDIA_LIMITS.video.loopMaxDurationMs / 1000} s at most`);
      const file = store('video', check.bytes, 'video/mp4');
      items.push({
        key: `clip.${c.name}.${c.device}.ar`, kind: 'video', sha256: sha256(check.bytes), width: check.video.width, height: check.video.height,
        durationMs: check.video.durationMs, posterKey, alt: c.alt, files: [file], capture: capture(`clip.${c.name}`, view),
      });
    }
    console.log(`clips: ${clips.filter((x) => encoded.has(x.name)).length}`);
  }
  if (TOUR) items.push(...(await tourItems(page, TOUR, capture)));
  await browser.close();

  const fresh = new Set(items.map((i) => i.key));
  if (MERGE) {
    // the base's items this run did not capture: kept as they are, their files copied from the base generation
    let copied = 0;
    for (const it of BASE) {
      if (fresh.has(it.key)) continue;
      for (const f of it.files) {
        const to = resolve(FILES, f.file);
        if (existsSync(to)) continue;
        const from = resolve(BASE_OUT, f.file);
        if (!existsSync(from)) throw new Error(`--merge: ${it.key}: ${f.file} is not in ${BASE_OUT}`);
        copyFileSync(from, to);
        copied++;
      }
      items.push(it);
    }
    console.log(`--merge: ${fresh.size} item(s) of this run, ${BASE.length - [...fresh].filter((k) => BASE.some((b) => b.key === k)).length} kept from the base (${copied} file(s) copied from ${BASE_OUT})`);
  }
  items.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const problems = seedManifestProblems(items);
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  // every file named exists with its sha256
  for (const it of items) for (const f of it.files) {
    const b = readFileSync(resolve(FILES, f.file));
    if (sha256(b) !== f.sha256 || b.length !== f.bytes) throw new Error(`${it.key}: ${f.file} does not match`);
  }
  // the directory holds this manifest's files only (an earlier generation's leftovers would be shipped by mistake)
  const named = new Set(items.flatMap((i) => i.files.map((f) => f.file)));
  let pruned = 0;
  for (const f of readdirSync(FILES)) if (!named.has(f)) { unlinkSync(resolve(FILES, f)); pruned++; }
  if (pruned) console.log(`out/: ${pruned} file(s) of an earlier generation removed`);
  writeFileSync(MANIFEST, ts(items));
  writeFileSync(resolve(OUT, 'contact-sheet.html'), contactSheet(items, MERGE ? fresh : new Set()));
  const bytes = items.flatMap((i) => i.files).reduce((a, f) => a + f.bytes, 0);
  const unique = new Set(items.flatMap((i) => i.files.map((f) => f.file))).size;
  if (MERGE) {
    // what a release adds: the files the base manifest did not name (media-ship copies only those; cms-sync creates their items)
    const baseFiles = new Set(BASE.flatMap((i) => i.files.map((f) => f.file)));
    const added = [...new Map(items.flatMap((i) => i.files).filter((f) => !baseFiles.has(f.file)).map((f) => [f.file, f.bytes])).values()];
    console.log(`new since the base: ${items.filter((i) => !BASE.some((b) => b.sha256 === i.sha256)).length} item(s), ${added.length} file(s), ${(added.reduce((a, b) => a + b, 0) / 1048576).toFixed(1)} MB`);
  }
  console.log(`manifest: ${items.length} items (${items.filter((i) => i.kind === 'image').length} pictures, ${videoCounts(items)}), ${unique} files, ${(bytes / 1048576).toFixed(1)} MB`);
  console.log(`  ${relative(ROOT, MANIFEST)}\n  ${relative(ROOT, resolve(OUT, 'contact-sheet.html'))}\n  ${relative(ROOT, FILES)}/ (${statSync(FILES).isDirectory() ? 'ok' : '?'})`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
