/**
 * Segment encryption exactly as `spike/s3/encrypt.mjs` (p9b-spike, S3 PASS in four engines) and docs/PHASE9-LMS-PLAN.md
 * §5.1 step 9: each segment whole with AES-128-CBC + PKCS#7, the key of its 60-s group floor((n − 1) / 10), the IV the
 * segment's media sequence number n as 16 big-endian bytes (RFC 8216 §5.2: no IV attribute in the playlist). init.mp4
 * stays clear. The keys live in this process's memory only: never on disk, never logged.
 */
import { createCipheriv, createHash, randomBytes } from 'node:crypto';

export const groupOf = (n: number, groupSegments = 10): number => Math.floor((n - 1) / groupSegments);

export function segmentIv(n: number): Buffer {
  const iv = Buffer.alloc(16);
  iv.writeBigUInt64BE(BigInt(n), 8);
  return iv;
}

export function encryptSegment(clear: Buffer, key: Buffer, n: number): Buffer {
  if (key.length !== 16) throw new Error('key must be 16 bytes');
  const c = createCipheriv('aes-128-cbc', key, segmentIv(n));
  return Buffer.concat([c.update(clear), c.final()]);
}

/** 16 CSPRNG bytes per group. */
export const newKeys = (groups: number): Buffer[] => Array.from({ length: groups }, () => randomBytes(16));

export const md5hex = (b: Buffer): string => createHash('md5').update(b).digest('hex');
