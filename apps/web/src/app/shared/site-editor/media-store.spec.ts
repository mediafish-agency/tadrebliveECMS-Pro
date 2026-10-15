import { describe, expect, it } from 'vitest';
import type { CmsMediaDto } from '@ecms/shared';
import { thumbSrc, variantFor } from './media-store';

const media = {
  variants: [
    { w: 1280, path: '/files/t7/ab/abc-1280.webp', sha256: 'b', bytes: 2 },
    { w: 640, path: '/files/t7/ab/abc-640.webp', sha256: 'a', bytes: 1 },
  ],
} as Pick<CmsMediaDto, 'variants'>;
const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';

describe('the editor\'s media thumbnails (Phase 5: the media CDN)', () => {
  it('without a media base: the stored same-origin path, as before', () => {
    expect(thumbSrc(media)).toBe('/files/t7/ab/abc-640.webp');
    expect(thumbSrc(media, null)).toBe('/files/t7/ab/abc-640.webp');
    expect(thumbSrc({ variants: [] })).toBeNull();
  });

  it('with AppContext.mediaBase(): through the CDN (display only)', () => {
    expect(thumbSrc(media, `${CDN}/`)).toBe(`${CDN}/files/t7/ab/abc-640.webp`);
    expect(variantFor(media, 1200)?.path).toBe('/files/t7/ab/abc-1280.webp');
  });
});
