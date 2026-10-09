/**
 * The headers a rendered draft is sent with (GET /__preview/:token). The renderer is S1's (site-kit seam
 * renderPreviewDocument()), so the protections the preview relies on are guaranteed here as well: a sandboxed,
 * opaque-origin frame that only /admin may embed (`Content-Security-Policy: sandbox allow-scripts allow-popups;
 * frame-ancestors 'self'`, X-Frame-Options SAMEORIGIN), never indexed, cached or sent as a Referer, never sniffed. A
 * renderer regression can never unsandbox a draft. Pure (unit-tested in test/cms/tokens.spec.ts).
 */

/** The preview policy of the seam contract (docs/CONTRACTS.md «site-kit seam»). */
export const PREVIEW_CSP = "sandbox allow-scripts allow-popups; frame-ancestors 'self'";
/** Sandbox flags a preview may carry: never allow-same-origin (the frame must stay an opaque origin), top navigation… */
const SANDBOX_FLAGS = new Set(['allow-scripts', 'allow-popups']);
/** Headers every rendered draft carries whatever the renderer returned. */
const FORCED_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
};
const FORCED_LOWER = new Set([...Object.keys(FORCED_HEADERS), 'Content-Security-Policy'].map((k) => k.toLowerCase()));

/** The renderer's CSP when it sandboxes the frame as the contract says (a subset of the flags, framed by 'self' only), else the contract's. */
function previewCsp(csp: string | undefined): string {
  const dirs = (csp ?? '').split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]);
  const first = (name: string) => dirs.find((d) => d[0]!.toLowerCase() === name);
  const sandbox = first('sandbox');
  const ancestors = first('frame-ancestors');
  const ok = !!sandbox && sandbox.slice(1).every((f) => SANDBOX_FLAGS.has(f.toLowerCase())) && ancestors?.slice(1).join(' ') === "'self'";
  return ok ? csp! : PREVIEW_CSP;
}

/** The seam's headers with the protections enforced; other headers pass through as they are. */
export function previewResponseHeaders(seam: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  let csp: string | undefined;
  for (const [k, v] of Object.entries(seam)) {
    if (k.toLowerCase() === 'content-security-policy') csp ??= v;
    else if (!FORCED_LOWER.has(k.toLowerCase())) out[k] = v;
  }
  if (!Object.keys(out).some((k) => k.toLowerCase() === 'content-type')) out['Content-Type'] = 'text/html; charset=utf-8';
  return { ...out, ...FORCED_HEADERS, 'Content-Security-Policy': previewCsp(csp) };
}
