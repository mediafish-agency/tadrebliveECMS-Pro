/**
 * The ~3-minute tour of every feature (Phase 11, docs/PHASE11-PLAN.md «K»; docs/CAMPAIGNS.md §3.4): an Arabic version
 * with Arabic captions and an English version with English captions, with the licensed `tour` track (music.ts).
 *
 *  - The words: docs/design/copy/tour.md (tour-deck.ts reads it: each chapter's title and captions, the prices from the
 *    shared data). The pictures: the storyboard below, on the showcase's real shots and clips (the Arabic version uses
 *    the Arabic clips where one exists; the English version the English screenshots, the camera numbers written for
 *    the Arabic picture and mirrored, as in kit.ts).
 *  - The stage: compose/tour.html — kit.js's devices, eased camera and captions in the 16:9 `tour` layout (the chapter's
 *    number and title above its captions on the reading side), each chapter fading in from the page and out to it.
 *  - Rendering: chapter by chapter (render.ts's virtual-time stepping, a frame every 1/30 s grabbed over CDP), each
 *    chapter encoded to a segment with the same parameters and its frames deleted at once (the disk is shared), then the
 *    segments joined losslessly (concat, stream copy), then the music: the 1080p master with the bed at −14 LUFS
 *    (AAC 160k), the site's copy scaled to 1280 × 720 with the bed at −16 LUFS (AAC 128k).
 *  - Outputs in .tmp/campaign/tour/: ECMS-Pro-tour-{ar,en}-1080p.mp4, site/tour-{ar,en}.mp4 and their posters,
 *    ECMS-Pro-tour-{ar,en}.srt, contact-sheet-{ar,en}.jpg, ECMS-Pro-tour-<date>.zip (with the music's licence record).
 *  - Checks (exit 1 on any): 175–190 s; exactly one AAC 48 kHz stereo track; loudness within ±1 LU of its target and
 *    true peak ≤ −1.5 dBTP; captions inside the safe zone; the site files through the API's own checkMediaVideo with
 *    M1's limits (240 s, 24 MB — raised here while this branch's MEDIA_LIMITS still has 120 s / 10 MB), H.264 High at
 *    level ≤ 4.1, 1280 × 720, faststart; the posters 1280 × 720, ≤ 120 KB; a licensed track, never the placeholder.
 *
 *   npx tsx scripts/campaign/tour.ts [--lang ar|en] [--workers 4] [--chapters 0,1,2] [--date YYYY-MM-DD]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { MEDIA_LIMITS } from '@ecms/shared';
import { checkMediaVideo } from '../../apps/api/src/core/media/video.js';
import { COMMON, FPS, LANGS, OUT, ROOT, WORK, type Lang } from './kit.js';
import { MAX_TRUE_PEAK, TARGETS, loudnessProblems, makeBed, measure, musicProblems, trackOf } from './music.js';
import { audioTrackProblems, clipFrames, probe, serve, type KitWindow } from './render.js';
import { TOUR, scenesOf, srtOf, tourStoryboardProblems, type TourChapter } from './tour-board.js';
import { tourDeck, type TourChapterCopy } from './tour-deck.js';
import { musicEntries, today, writeZip, type Entry } from './zip.js';

/* ------------------------------------------------------------------------------------------------ args */

const argv = process.argv.slice(2);
const opt = (n: string, d: string) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1]! : d; };
const ONLY_LANG = opt('--lang', '');
const WORKERS = Math.max(1, Math.min(4, Number(opt('--workers', '4'))));
const CHAPTERS = opt('--chapters', '');

export const TOUR_DIR = resolve(OUT, 'tour');
const SITE_DIR = resolve(TOUR_DIR, 'site');
const TOUR_WORK = resolve(WORK, 'tour');
const SAMPLES = resolve(TOUR_WORK, 'samples');
const W = 1920;
const H = 1080;
/** captions and titles keep clear of the edges (16:9: 64 px at the sides, 48 px top and bottom) */
const SAFE_TOUR = { top: 48, bottom: 48, left: 64, right: 64 };
/** the site's copy: M1's MEDIA_LIMITS.video for a click-to-play video (docs/PHASE11-PLAN.md «M1») */
const SITE_LIMITS = { maxBytes: 24 * 1024 * 1024, maxDurationMs: 240_000, maxLevel: 41 };
const POSTER_MAX = 120 * 1024;

/* ------------------------------------------------------------------------------------------------ rendering */

const X264_TOUR = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact'];
const COLOR = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

/** One chapter of one language → its segment (video only), its frames deleted once encoded; the problems of its checks. */
async function renderChapter(browser: Browser, origin: string, ch: TourChapter, copy: TourChapterCopy, lang: Lang, frames: Record<string, number>, seg: string): Promise<string[]> {
  const dir = resolve(TOUR_WORK, 'frames', `${lang}-${String(ch.n).padStart(2, '0')}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const problems: string[] = [];
  const total = ch.scenes.reduce((a, s) => a + s.dur, 0);
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  try {
    await page.goto(`${origin}/compose/tour.html`);
    const scenes = scenesOf(ch, copy, lang);
    const common = ch.kind === 'outro' ? { ...COMMON, endTitle: copy.title, endSub: copy.caps[0] ?? COMMON.endSub } : COMMON;
    const spec = {
      format: { w: W, h: H, stage: 'tour', seconds: total }, lang, theme: 'paper', scenes, common, clipFrames: frames,
      chapter: ch.kind === 'chapter' ? { num: String(ch.n).padStart(2, '0'), title: copy.title[lang] } : null,
      fadeIn: ch.n > 0, fadeOut: 0.45,
    };
    const res = await page.evaluate(async (s) => (window as unknown as KitWindow).KIT.setupVideo(s), spec);
    if (Math.abs(res.total - total) > 0.01) problems.push(`chapter ${ch.n}: the stage lasts ${res.total} s`);
    const cdp = await page.context().newCDPSession(page);
    const n = Math.round(total * FPS);
    // checked (and kept for review): the middle and the end of every scene
    const sampleAt = new Set(ch.scenes.flatMap((s, i) => {
      const a = ch.scenes.slice(0, i).reduce((x, y) => x + y.dur, 0);
      return [a + s.dur / 2, a + s.dur - 0.7];
    }).map((t) => Math.round(t * FPS)));
    for (let i = 0; i < n; i++) {
      const t = i / FPS;
      await page.evaluate((tt) => (window as unknown as KitWindow).KIT.seek(tt), t);
      const img = (await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true })) as { data: string };
      writeFileSync(resolve(dir, `${String(i + 1).padStart(5, '0')}.jpg`), Buffer.from(img.data, 'base64'));
      if (sampleAt.has(i)) {
        const r = await page.evaluate((s) => (window as unknown as KitWindow).KIT.check(s), { lang, safe: SAFE_TOUR, maxLines: 4 });
        for (const x of r.problems) if (!x.includes('overlaps a device')) problems.push(`chapter ${ch.n} t=${t.toFixed(1)}s ${x}`);
        mkdirSync(resolve(SAMPLES, lang), { recursive: true });
        writeFileSync(resolve(SAMPLES, lang, `ch${String(ch.n).padStart(2, '0')}-t${t.toFixed(1).padStart(4, '0')}.jpg`), Buffer.from(img.data, 'base64'));
      }
    }
    await cdp.detach();
  } finally {
    await page.close();
  }
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', resolve(dir, '%05d.jpg'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-r', String(FPS), ...X264_TOUR, '-an', ...COLOR, seg]);
  rmSync(dir, { recursive: true, force: true });
  const p = probe(seg);
  if (Math.abs(p.seconds - total) > 0.05) problems.push(`chapter ${ch.n}: segment lasts ${p.seconds} s, want ${total}`);
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${lang} chapter ${String(ch.n).padStart(2, '0')} «${copy.title[lang]}» ${total} s${problems.length ? `\n     ${problems.join('\n     ')}` : ''}`);
  return problems;
}

/** checkMediaVideo (the API's own) with M1's limits for a click-to-play video, also while this branch has the old ones. */
function checkSiteVideo(buf: Buffer): ReturnType<typeof checkMediaVideo> {
  const lim = MEDIA_LIMITS.video as { maxBytes: number; maxDurationMs: number };
  const saved = { maxBytes: lim.maxBytes, maxDurationMs: lim.maxDurationMs };
  lim.maxBytes = Math.max(lim.maxBytes, SITE_LIMITS.maxBytes);
  lim.maxDurationMs = Math.max(lim.maxDurationMs, SITE_LIMITS.maxDurationMs);
  try { return checkMediaVideo(buf); } finally { Object.assign(lim, saved); }
}

interface LangResult { lang: Lang; master: string; site: string; poster: string; srt: string; sheet: string; seconds: number; problems: string[]; numbers: Record<string, string | number> }

async function renderLang(browser: Browser, origin: string, lang: Lang, frames: Record<string, number>, deck: TourChapterCopy[]): Promise<LangResult> {
  const problems: string[] = [];
  const segDir = resolve(TOUR_WORK, 'segments', lang);
  mkdirSync(segDir, { recursive: true });
  const chapters = TOUR.filter((c) => !CHAPTERS || CHAPTERS.split(',').map(Number).includes(c.n));
  const queue = [...chapters];
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    for (let ch = queue.shift(); ch; ch = queue.shift()) {
      problems.push(...await renderChapter(browser, origin, ch, deck.find((d) => d.n === ch!.n)!, lang, frames, resolve(segDir, `ch${String(ch.n).padStart(2, '0')}.mp4`)));
    }
  }));
  // --chapters: only those chapters' segments and samples (for a review), nothing joined
  if (CHAPTERS) return { lang, master: '', site: '', poster: '', srt: '', sheet: '', seconds: 0, problems, numbers: {} };
  // the segments joined losslessly (the same encoder parameters: stream copy)
  const list = resolve(segDir, 'list.txt');
  const segs = TOUR.map((c) => resolve(segDir, `ch${String(c.n).padStart(2, '0')}.mp4`));
  const missing = segs.filter((s) => !existsSync(s));
  if (missing.length) throw new Error(`tour ${lang}: segments missing (render every chapter): ${missing.join(', ')}`);
  writeFileSync(list, segs.map((s) => `file '${s}'`).join('\n'));
  const joined = resolve(segDir, 'joined.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-map_metadata', '-1', '-fflags', '+bitexact', joined]);
  const total = TOUR.reduce((a, c) => a + c.scenes.reduce((x, s) => x + s.dur, 0), 0);
  // the music: the master's bed (−14 LUFS, 160k) and the site's (−16 LUFS, 128k), mixed once for both languages
  const bedMaster = makeBed({ role: 'tour', offset: trackOf('tour').offsets[0] ?? 0, seconds: total, target: TARGETS.tour, out: resolve(TOUR_WORK, 'beds', `tour_${total}s.m4a`) });
  const bedSite = makeBed({ role: 'tour', offset: trackOf('tour').offsets[0] ?? 0, seconds: total, target: TARGETS.site, out: resolve(TOUR_WORK, 'beds', `tour-site_${total}s.m4a`) });
  for (const b of [bedMaster, bedSite]) if (b.placeholder) problems.push(`the tour's music is the placeholder (${b.label})`);
  mkdirSync(SITE_DIR, { recursive: true });
  const master = resolve(TOUR_DIR, `ECMS-Pro-tour-${lang}-1080p.mp4`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', joined, '-i', bedMaster.file, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-t', String(total), '-movflags', '+faststart', '-map_metadata', '-1', '-fflags', '+bitexact', master]);
  // the site's copy: 1280 × 720, High ≤ 4.1, under 24 MB (a higher CRF when a pass comes out too big)
  const site = resolve(SITE_DIR, `tour-${lang}.mp4`);
  for (const [crf, maxrate] of [[23, 850], [26, 700], [29, 550]] as const) {
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-i', joined, '-i', bedSite.file, '-map', '0:v:0', '-map', '1:a:0',
      '-vf', 'scale=1280:720:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-maxrate', `${maxrate}k`, '-bufsize', `${maxrate * 2}k`,
      '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p', '-g', '60', '-r', String(FPS), '-c:a', 'copy', '-t', String(total), '-movflags', '+faststart',
      '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', ...COLOR, site,
    ]);
    if (statSync(site).size <= SITE_LIMITS.maxBytes * 0.97) break;
  }
  // checks: the master and the site's copy
  const numbers: Record<string, string | number> = {};
  for (const [file, target, kind] of [[master, TARGETS.tour, 'master'], [site, TARGETS.site, 'site']] as const) {
    const p = probe(file);
    const l = measure(file);
    const bytes = statSync(file).size;
    const w = `${lang} ${kind}`;
    if (p.seconds < 175 || p.seconds > 190) problems.push(`${w}: ${p.seconds} s outside 175–190`);
    if (p.codec !== 'h264' || p.profile !== 'High') problems.push(`${w}: codec ${p.codec} ${p.profile}`);
    if (p.fps !== '30/1') problems.push(`${w}: fps ${p.fps}`);
    if (!p.faststart) problems.push(`${w}: moov after mdat`);
    problems.push(...audioTrackProblems(p).map((x) => `${w}: ${x}`), ...loudnessProblems(l, target).map((x) => `${w}: ${x}`));
    if (kind === 'master' && (p.width !== W || p.height !== H)) problems.push(`${w}: ${p.width}×${p.height}`);
    if (kind === 'site') {
      if (p.width !== 1280 || p.height !== 720) problems.push(`${w}: ${p.width}×${p.height}, want 1280×720`);
      if (p.level > SITE_LIMITS.maxLevel) problems.push(`${w}: level ${p.level / 10} > 4.1`);
      if (bytes > SITE_LIMITS.maxBytes) problems.push(`${w}: ${bytes} bytes > 24 MB`);
      const chk = checkSiteVideo(readFileSync(file));
      if (!chk.ok) problems.push(`${w}: checkMediaVideo refused it (${chk.reason})`);
      else if (!chk.video.audio || chk.video.durationMs > SITE_LIMITS.maxDurationMs) problems.push(`${w}: checkMediaVideo: audio ${chk.video.audio}, ${chk.video.durationMs} ms`);
      else numbers[`${kind}Codec`] = chk.video.codec;
    }
    Object.assign(numbers, { [`${kind}Seconds`]: Number(p.seconds.toFixed(3)), [`${kind}MB`]: Number((bytes / 1024 / 1024).toFixed(2)), [`${kind}Lufs`]: l.i, [`${kind}TruePeak`]: l.tp });
  }
  // the poster (the title card, from the master) at ≤ 120 KB
  const poster = resolve(SITE_DIR, `tour-${lang}-poster.jpg`);
  for (const q of [3, 4, 5, 6, 8, 10, 12]) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '4.2', '-i', master, '-frames:v', '1', '-vf', 'scale=1280:720:flags=lanczos', '-q:v', String(q), poster]);
    if (statSync(poster).size <= POSTER_MAX) break;
  }
  const ps = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', poster]).toString().trim();
  if (ps !== '1280,720') problems.push(`${lang} poster: ${ps}`);
  if (statSync(poster).size > POSTER_MAX) problems.push(`${lang} poster: ${statSync(poster).size} bytes > 120 KB`);
  numbers.posterKB = Math.round(statSync(poster).size / 1024);
  // the captions file and the contact sheet (a frame per chapter)
  const srt = resolve(TOUR_DIR, `ECMS-Pro-tour-${lang}.srt`);
  writeFileSync(srt, srtOf(lang, deck));
  const sheet = resolve(TOUR_DIR, `contact-sheet-${lang}.jpg`);
  const tiles = resolve(TOUR_WORK, 'tiles', lang);
  rmSync(tiles, { recursive: true, force: true });
  mkdirSync(tiles, { recursive: true });
  let t0 = 0;
  TOUR.forEach((c, i) => {
    const d = c.scenes.reduce((a, s) => a + s.dur, 0);
    const at = c.kind === 'chapter' ? t0 + Math.min(d - 1, c.scenes[0]!.dur * 0.75) : t0 + d / 2;
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', master, '-frames:v', '1', '-vf', 'scale=480:270', resolve(tiles, `${String(i).padStart(2, '0')}.png`)]);
    t0 += d;
  });
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', '1', '-i', resolve(tiles, '%02d.png'), '-vf', 'tile=4x4:padding=6:margin=6:color=white', '-frames:v', '1', '-q:v', '3', sheet]);
  return { lang, master, site, poster, srt, sheet, seconds: Number(probe(master).seconds.toFixed(3)), problems, numbers };
}

/* ------------------------------------------------------------------------------------------------ main */

async function main(): Promise<void> {
  const deck = tourDeck();
  const pre = [...tourStoryboardProblems(deck), ...musicProblems(true)];
  if (pre.length) { console.error(`the tour cannot render:\n  ${pre.join('\n  ')}`); process.exit(1); }
  const frames = clipFrames(TOUR.flatMap((c) => c.scenes.flatMap((s) => (s.pic.src.startsWith('clip:') ? [s.pic.src.slice(5)] : []))));
  mkdirSync(TOUR_DIR, { recursive: true });
  const { server, origin } = await serve();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--force-color-profile=srgb', '--hide-scrollbars', '--font-render-hinting=none'] });
  const results: LangResult[] = [];
  const t0 = Date.now();
  try {
    for (const lang of LANGS.filter((l) => !ONLY_LANG || l === ONLY_LANG)) results.push(await renderLang(browser, origin, lang, frames, deck));
  } finally {
    await browser.close();
    server.close();
  }
  const problems = results.flatMap((r) => r.problems);
  writeFileSync(resolve(TOUR_DIR, 'tour.json'), `${JSON.stringify(results.map((r) => ({ ...r, master: r.master.replace(`${ROOT}/`, ''), site: r.site.replace(`${ROOT}/`, ''), poster: r.poster.replace(`${ROOT}/`, ''), srt: r.srt.replace(`${ROOT}/`, ''), sheet: r.sheet.replace(`${ROOT}/`, '') })), null, 1)}\n`);
  for (const r of results) console.log(`${r.lang}: ${JSON.stringify(r.numbers)}`);
  if (problems.length) { console.error(`${problems.length} problem(s):\n  ${problems.join('\n  ')}`); process.exit(1); }
  // the zip: both 1080p masters, the SRTs, the posters and the music's licence record (both languages rendered only)
  if (results.length === LANGS.length && !CHAPTERS) {
    const di = argv.indexOf('--date');
    const date = di >= 0 ? argv[di + 1]! : today();
    const root = `ECMS-Pro-tour-${date}`;
    const entries: Entry[] = [
      ...results.flatMap((r) => [
        { name: `${root}/${r.master.split('/').pop()}`, data: readFileSync(r.master), compress: false },
        { name: `${root}/${r.srt.split('/').pop()}`, data: readFileSync(r.srt), compress: true },
        { name: `${root}/${r.poster.split('/').pop()}`, data: readFileSync(r.poster), compress: false },
      ]),
      ...musicEntries(root),
    ].sort((a, b) => a.name.localeCompare(b.name));
    const zip = resolve(TOUR_DIR, `${root}.zip`);
    const z = writeZip(zip, entries, date);
    console.log(`${zip.replace(`${ROOT}/`, '')}: ${z.files} files, ${(z.bytes / 1024 / 1024).toFixed(1)} MB`);
  }
  console.log(`the tour in ${((Date.now() - t0) / 1000).toFixed(0)} s; peak ≤ ${MAX_TRUE_PEAK} dBTP; samples in ${SAMPLES.replace(`${ROOT}/`, '')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts/campaign/tour.ts')) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
