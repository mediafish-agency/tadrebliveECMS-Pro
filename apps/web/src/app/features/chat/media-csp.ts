/**
 * OWNER: W2. Can this page play a blob: audio / video? The inbox fetches every media object as a blob (no token ever
 * in a URL), and the SPA's Content-Security-Policy decides whether <audio> / <video> may play it: `media-src`, else
 * `default-src`. Production's policy today (deploy/caddy common.caddy / center.caddy) allows blob: for images only, so
 * a voice note or a video is then offered as «تنزيل» instead of a player — never a blocked load (a console error). The
 * policy is read once from the page's own response headers (a same-origin HEAD of the current address); no header (the
 * dev server) = allowed. Once the policy gains `media-src 'self' blob:` the players appear by themselves.
 */

/** Does a CSP header value (one or more policies, comma-separated) let blob: media load? */
export function cspAllowsBlobMedia(header: string | null | undefined): boolean {
  if (!header?.trim()) return true;
  for (const policy of header.split(',')) {
    const dirs = new Map<string, string[]>();
    for (const d of policy.split(';')) {
      const [name, ...values] = d.trim().split(/\s+/);
      if (name && !dirs.has(name.toLowerCase())) dirs.set(name.toLowerCase(), values.map((v) => v.toLowerCase()));
    }
    const src = dirs.get('media-src') ?? dirs.get('default-src');
    if (src && !src.includes('blob:') && !src.includes('*')) return false;
  }
  return true;
}

let probe: Promise<boolean> | null = null;

/** Once per page load: the current document's policy (a failure = not allowed: the download fallback is always safe). */
export function blobMediaAllowed(win: Window | null = typeof window === 'undefined' ? null : window): Promise<boolean> {
  if (!win) return Promise.resolve(false);
  probe ??= win
    .fetch(win.location.href, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' })
    .then((r) => cspAllowsBlobMedia(r.headers.get('content-security-policy')))
    .catch(() => false);
  return probe;
}

/** Specs only. */
export function resetBlobMediaProbe(): void {
  probe = null;
}
