// What a player gets after the worker's run against the local stack (test/e2e/local-stack.sh): the media `ready` with
// its manifest, the job `done`, the worker row; the sealed keys of the attempt opened with the API's own code (the KEK
// = ECMS_SECRET_KEY of the stack's env); every object under the prefix public-read + immutable + typed in the bucket;
// every rendition fetched from the CDN, decrypted segment by segment (the key of floor((n − 1) / 10), IV = n) and read
// by ffprobe (duration, size); the poster a JPEG; and no token, key or signature in the worker's log.
// Run from apps/api with the stack's env file: node --env-file=<api.env> <this> --tenant-db … --media … --s3 … --cdn …
import { spawnSync } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';

const { values: a } = parseArgs({ options: Object.fromEntries(['tenant-db', 'media', 's3', 'cdn', 'out', 'token', 'log'].map((k) => [k, { type: 'string' }])) });
const { openContentKey } = await import(resolve('dist/learning/video/content-keys.js'));
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? '✓' : '✗'} ${what}`);
  if (!ok) failures.push(what);
};
const client = async (database) => {
  const c = new pg.Client({ host: process.env.DB_HOST ?? 'localhost', port: Number(process.env.DB_PORT ?? 5433), user: process.env.DB_USER ?? 'ecms_app', password: process.env.DB_PASSWORD ?? 'ecms_dev_pw', database });
  await c.connect();
  return c;
};

const t = await client(a['tenant-db']);
const p = await client(process.env.PLATFORM_DB);
const mediaId = Number(a.media);
const m = (await t.query('select status, attempt, manifest, key_groups, cdn_prefix, poster_path, stored_bytes, duration_ms, width, height, src_delete_after from lrn_media where id = $1', [mediaId])).rows[0];
const job = (await p.query('select status, attempt, active_sec, ladder, stage, progress, worker_id, last_error from learning_jobs where media_id = $1 order by id desc limit 1', [mediaId])).rows[0];
const workers = (await p.query('select worker_id, version, state, capacity from learning_workers')).rows;
check(m.status === 'ready', `media ${mediaId}: ${m.status}, attempt ${m.attempt}, ${m.width}x${m.height}, ${(m.duration_ms / 1000).toFixed(1)} s, stored ${m.stored_bytes} bytes`);
check(job?.status === 'done', `job: ${job?.status}, active ${job?.active_sec} s, ladder ${job?.ladder?.join(',')}, worker ${job?.worker_id}${job?.last_error ? `, last error ${job.last_error}` : ''}`);
check(workers.some((w) => w.worker_id === 'local1' && w.version === '1.0.0'), `learning_workers: ${workers.map((w) => `${w.worker_id}/${w.version} ${w.state} ffmpeg ${w.capacity?.ffmpeg}`).join('; ')}`);
const man = m.manifest;
check(man?.v === 1 && man.prefix === m.cdn_prefix && man.segmentSec === 6 && man.keyGroupSegments === 10, `manifest v1 under ${m.cdn_prefix}: ${man?.renditions.map((r) => `${r.name} ${r.resolution} ${r.segments} seg ${r.avgBandwidth} b/s`).join(', ')}`);

const rows = (await t.query('select group_no, key_sealed from lrn_media_keys where media_id = $1 and attempt = $2 order by group_no', [mediaId, m.attempt])).rows;
const keys = rows.map((r) => openContentKey(a['tenant-db'], mediaId, m.attempt, Number(r.group_no), r.key_sealed));
check(keys.length === m.key_groups && keys.every((k) => k.length === 16), `${keys.length} sealed keys = key_groups ${m.key_groups}, opened with the KEK`);

const objects = await (await fetch(`${a.s3}/__objects?prefix=${encodeURIComponent(`${m.cdn_prefix}/`)}`)).json();
check(objects.length > 0 && objects.every((o) => o.acl === 'public-read' && /immutable/.test(o.cacheControl ?? '') && (o.key.endsWith('.jpg') ? o.contentType === 'image/jpeg' : o.contentType === 'video/mp4')),
  `${objects.length} objects under the prefix: all public-read, immutable, typed`);

let totalBytes = 0;
const get = async (key) => {
  const r = await fetch(`${a.cdn}/${key}`);
  if (!r.ok) throw new Error(`CDN ${key}: ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  totalBytes += b.length;
  return b;
};
for (const r of man.renditions) {
  const parts = [await get(`${man.prefix}/${r.name}/init.mp4`)];
  let clearHeaders = 0;
  for (let n = 1; n <= r.segments; n++) {
    const enc = await get(`${man.prefix}/${r.name}/${String(n).padStart(5, '0')}.m4s`);
    if (/styp|moof/.test(enc.subarray(4, 8).toString('latin1'))) clearHeaders++;
    const iv = Buffer.alloc(16);
    iv.writeBigUInt64BE(BigInt(n), 8);
    const d = createDecipheriv('aes-128-cbc', keys[Math.floor((n - 1) / 10)], iv);
    parts.push(Buffer.concat([d.update(enc), d.final()]));
  }
  const file = join(a.out, `${r.name}.mp4`);
  writeFileSync(file, Buffer.concat(parts));
  const pr = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  const info = JSON.parse(pr.stdout || '{}');
  const v = info.streams?.find((s) => s.width);
  const dur = Number(info.format?.duration ?? 0);
  const want = r.durations.reduce((s, x) => s + x, 0);
  check(pr.status === 0 && clearHeaders === 0 && `${v?.width}x${v?.height}` === r.resolution && Math.abs(dur - want) < 1 && Math.abs(dur * 1000 - m.duration_ms) < 1500,
    `${r.name}: ${r.segments} segments from the CDN, none clear, decrypted → ${info.streams?.map((s) => s.codec_name).join('+')} ${v?.width}x${v?.height} ${v?.avg_frame_rate} ${dur.toFixed(2)} s`);
}
const poster = await get(`${man.prefix}/poster.jpg`);
check(poster.subarray(0, 3).toString('hex') === 'ffd8ff', `poster.jpg: a JPEG of ${poster.length} bytes`);

if (a.log) {
  const log = readFileSync(a.log, 'utf8');
  const leaks = [a.token, ...keys.flatMap((k) => [k.toString('base64'), k.toString('hex')])].filter((s) => s && log.includes(s));
  check(leaks.length === 0 && !/X-Amz-Signature/i.test(log), `the worker's log (${log.split('\n').length} lines): no token, no key, no signature`);
}
console.log(`SUMMARY ${JSON.stringify({ media: mediaId, attempt: m.attempt, keyGroups: m.key_groups, renditions: man.renditions.map((r) => r.name), objects: objects.length, outMb: Math.round(totalBytes / 1048576 * 10) / 10, activeSec: job?.active_sec })}`);
await t.end();
await p.end();
process.exit(failures.length ? 1 : 0);
