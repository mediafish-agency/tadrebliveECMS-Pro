/**
 * hls.js 1.7.3's LIGHT build (`hls.js/light` → dist/hls.light.mjs): its package exports list no types for the subpath,
 * and the light build is the full one's API without the features it leaves out (no subtitles, no CMCD, no DRM) —
 * AES-128 included. The protected player imports it lazily (lrn-player.ts).
 */
declare module 'hls.js/light' {
  import Hls from 'hls.js';
  export default Hls;
}
