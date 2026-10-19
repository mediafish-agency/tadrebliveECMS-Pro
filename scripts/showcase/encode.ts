/**
 * Encodes the recorded clips (e2e/showcase/clips.spec.ts → .tmp/showcase/clips/<name>/f*.jpg + frames.json) into the
 * product loops of the site (docs/SHOWCASE.md «Clips», docs/PHASE7-PLAN.md §D): each frame held for its real duration
 * (ffmpeg's concat demuxer), 30 fps constant, the long edge at 1280 px (a desk clip 1280 × 800, a phone clip
 * 592 × 1280), H.264 High 4.1, yuv420p, faststart, NO audio track, no metadata, bit-exact flags:
 *
 *   libx264 -crf 20 -preset slow -profile:v high -level 4.1 -pix_fmt yuv420p -movflags +faststart -an -map_metadata -1 -fflags +bitexact
 *
 * plus a poster per clip (the frame the clip marked, else its last one; PNG at the frame's own size) for scripts/showcase/prepare.ts. Checks every
 * clip: 6–12 s (a loop ≤ 20 s), ≤ 10 MB (aiming at 1–3 MB).
 *
 *   npx tsx scripts/showcase/encode.ts [name …]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OUT } from '../../e2e/showcase/lib/world.js';

interface Frames { started: number; end: number; posterAt?: number | null; frames: { file: string; t: number }[] }
interface ClipEntry { name: string; device: 'desk' | 'phone'; alt: { ar: string; en: string } }

const CLIPS = resolve(OUT, 'clips');
const FPS = 30;
const MIN_S = 6;
const MAX_S = 12;
const LOOP_MAX_S = 20;
const MAX_BYTES = 10 * 1024 * 1024;

function ffprobeDuration(file: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim();
  return Number(out);
}

function encode(entry: ClipEntry): { file: string; poster: string; seconds: number; bytes: number; width: number; height: number } {
  const dir = resolve(CLIPS, entry.name);
  const f = JSON.parse(readFileSync(resolve(dir, 'frames.json'), 'utf8')) as Frames;
  if (f.frames.length < 2) throw new Error(`${entry.name}: ${f.frames.length} frame(s) recorded`);
  // each frame lasts until the next one (the last until the end of the recording); a long still is kept as it is,
  // the whole clip is then fitted into MAX_S by speeding up evenly when it ran longer
  const durations = f.frames.map((fr, i) => Math.max(1 / FPS, (f.frames[i + 1]?.t ?? f.end) - fr.t));
  let total = durations.reduce((a, b) => a + b, 0);
  const speed = total > MAX_S ? total / MAX_S : 1;
  const scaled = durations.map((d) => d / speed);
  total /= speed;
  const list = [...f.frames.map((fr, i) => `file '${fr.file}'\nduration ${scaled[i]!.toFixed(4)}`), `file '${f.frames.at(-1)!.file}'`].join('\n');
  writeFileSync(resolve(dir, 'list.txt'), `${list}\n`);
  const out = resolve(CLIPS, `${entry.name}.mp4`);
  // the long edge at 1280, even sizes
  const scale = entry.device === 'phone' ? 'scale=-2:1280:flags=lanczos' : 'scale=1280:-2:flags=lanczos';
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', resolve(dir, 'list.txt'),
    '-vf', `${scale},fps=${FPS},format=yuv420p`,
    '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-an', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-x264-params', 'threads=1',
    out,
  ], { cwd: dir });
  const poster = resolve(CLIPS, `${entry.name}.poster.png`);
  // the poster: the frame on screen at the clip's mark, else the last one
  const posterFrame = f.posterAt ? [...f.frames].reverse().find((fr) => fr.t <= f.posterAt!) ?? f.frames.at(-1)! : f.frames.at(-1)!;
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', resolve(dir, posterFrame.file), '-frames:v', '1', '-map_metadata', '-1', '-fflags', '+bitexact', poster]);
  const seconds = ffprobeDuration(out);
  const bytes = statSync(out).size;
  const dims = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).toString().trim().split(',').map(Number);
  if (seconds < MIN_S - 0.5) console.warn(`! ${entry.name}: ${seconds.toFixed(1)} s, under ${MIN_S} s`);
  if (seconds > LOOP_MAX_S) throw new Error(`${entry.name}: ${seconds.toFixed(1)} s, over the loop limit of ${LOOP_MAX_S} s`);
  if (bytes > MAX_BYTES) throw new Error(`${entry.name}: ${(bytes / 1048576).toFixed(1)} MB, over 10 MB`);
  void total;
  return { file: out, poster, seconds, bytes, width: dims[0]!, height: dims[1]! };
}

const index = resolve(CLIPS, 'index.json');
if (!existsSync(index)) throw new Error('no .tmp/showcase/clips/index.json: record the clips first (--project=clips)');
const entries = (JSON.parse(readFileSync(index, 'utf8')) as ClipEntry[]).filter((e) => process.argv.length <= 2 || process.argv.slice(2).includes(e.name));
const report: Record<string, unknown>[] = [];
for (const e of entries) {
  const r = encode(e);
  report.push({ name: e.name, device: e.device, seconds: Number(r.seconds.toFixed(2)), mb: Number((r.bytes / 1048576).toFixed(2)), size: `${r.width}×${r.height}` });
  console.log(`${e.name.padEnd(20)} ${r.seconds.toFixed(1).padStart(5)} s  ${(r.bytes / 1048576).toFixed(2).padStart(5)} MB  ${r.width}×${r.height}`);
}
writeFileSync(resolve(CLIPS, 'encoded.json'), JSON.stringify(report, null, 2));
