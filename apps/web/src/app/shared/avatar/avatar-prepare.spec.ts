/**
 * «الصورة الشخصية» in the browser (avatar-prepare.ts): the centre square of the cropper's output, both sizes drawn at
 * exactly 256² and 64², the quality stepping down to fit 100 KB, and the multipart parts (no other field).
 */
import { describe, expect, it, vi } from 'vitest';
import { AVATAR_LIMITS } from '@ecms/shared';
import { avatarFormData, prepareAvatar, squareCrop } from './avatar-prepare';

describe('squareCrop', () => {
  it('the centre square of any picture (a crop a pixel off, a portrait, a landscape)', () => {
    expect(squareCrop(512, 512)).toEqual({ sx: 0, sy: 0, side: 512 });
    expect(squareCrop(513, 512)).toEqual({ sx: 0, sy: 0, side: 512 });
    expect(squareCrop(400, 900)).toEqual({ sx: 0, sy: 250, side: 400 });
    expect(squareCrop(1920, 1080)).toEqual({ sx: 420, sy: 0, side: 1080 });
    expect(squareCrop(0, 0).side).toBe(1);
  });
});

/** A fake canvas: records what is drawn; toBlob answers `sizes[call]` bytes of image/webp. */
function fakeDoc(sizes: number[]) {
  const drawn: { size: [number, number]; args: number[] }[] = [];
  const qualities: number[] = [];
  let call = 0;
  const doc = {
    createElement: () => {
      const canvas = {
        width: 0, height: 0,
        getContext: () => ({ drawImage: (...a: unknown[]) => drawn.push({ size: [canvas.width, canvas.height], args: a.slice(1) as number[] }) }),
        toBlob: (cb: (b: Blob | null) => void, type: string, q: number) => {
          qualities.push(q);
          cb(new Blob([new Uint8Array(sizes[call++] ?? 10)], { type }));
        },
      };
      return canvas;
    },
  } as unknown as Document;
  return { doc, drawn, qualities };
}

describe('prepareAvatar', () => {
  const bitmap = (w: number, h: number) => ({ width: w, height: h, close: vi.fn() });

  it('both sizes at exactly 256² and 64² from the centre square; the quality steps down until a file fits 100 KB', async () => {
    const bm = bitmap(600, 640);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bm));
    const { doc, drawn, qualities } = fakeDoc([AVATAR_LIMITS.maxBytes + 1, AVATAR_LIMITS.maxBytes, 900]);
    const out = await prepareAvatar(new Blob(['x']), doc);
    expect(drawn.map((d) => d.size)).toEqual([[256, 256], [64, 64]]);
    expect(drawn[0]!.args).toEqual([0, 20, 600, 600, 0, 0, 256, 256]);
    expect(out[256].size).toBe(AVATAR_LIMITS.maxBytes);
    expect(out[64].size).toBe(900);
    expect(qualities).toEqual([0.9, 0.82, 0.9]);
    expect(bm.close).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('a picture no quality brings under 100 KB: too_detailed; an undecodable one: unreadable', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap(300, 300)));
    await expect(prepareAvatar(new Blob(['x']), fakeDoc(Array(6).fill(AVATAR_LIMITS.maxBytes + 1)).doc)).rejects.toMatchObject({ code: 'too_detailed' });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('bad'); }));
    await expect(prepareAvatar(new Blob(['x']), fakeDoc([]).doc)).rejects.toMatchObject({ code: 'unreadable' });
    vi.unstubAllGlobals();
  });

  it('the multipart body: `v256` and `v64` only', () => {
    const form = avatarFormData({ 256: new Blob(['a'], { type: 'image/webp' }), 64: new Blob(['b'], { type: 'image/webp' }) });
    expect([...form.keys()]).toEqual(['v256', 'v64']);
    expect((form.get('v64') as File).name).toBe('v64.webp');
  });
});
