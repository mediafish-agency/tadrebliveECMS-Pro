import { describe, expect, it } from 'vitest';
import { gb, hm, share } from './console-format';

/** OWNER: video-core (Phase 9b, L-C2). The console pages' formatting. */
describe('«معالجة الفيديو» / «استهلاك التعلّم» formatting', () => {
  it('h:mm, GB, shares', () => {
    expect(hm(null)).toBe('—');
    expect(hm(59)).toBe('0:01');
    expect(hm(3 * 3600 + 25 * 60)).toBe('3:25');
    expect(gb(null)).toBe('—');
    expect(gb(1.5 * 1024 ** 3)).toBe('1.5 GB');
    expect(share(50, 200)).toBe(25);
    expect(share(5, 0)).toBe(0);
  });
});
