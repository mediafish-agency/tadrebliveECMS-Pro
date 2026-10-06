import { describe, expect, it } from 'vitest';
import { fitWithin, logoFileName } from './logo-prepare';

describe('fitWithin: the logo is scaled down to 512 px on its longer side, never up', () => {
  it('scales the longer side to the target and keeps the ratio', () => {
    expect(fitWithin(600, 600)).toEqual({ width: 512, height: 512 });
    expect(fitWithin(2000, 500)).toEqual({ width: 512, height: 128 });
    expect(fitWithin(300, 1200)).toEqual({ width: 128, height: 512 });
  });

  it('leaves a small image as it is, and never reaches 0', () => {
    expect(fitWithin(200, 80)).toEqual({ width: 200, height: 80 });
    expect(fitWithin(5000, 1)).toEqual({ width: 512, height: 1 });
  });
});

describe('logoFileName', () => {
  it('follows the encoded type', () => {
    expect(logoFileName(new Blob([], { type: 'image/png' }))).toBe('logo.png');
    expect(logoFileName(new Blob([], { type: 'image/webp' }))).toBe('logo.webp');
    expect(logoFileName(new Blob([], { type: 'image/jpeg' }))).toBe('logo.jpg');
  });
});
