/**
 * OWNER: L-W3. `/portal/login?next=` — where a sign-in continues (the center website's «ابدأ التعلّم» links to
 * `/portal/login?next=/portal/learn`). ONLY a same-origin path inside the portal is ever followed: it starts with
 * `/portal` (then the end, `/`, `?` or `#`), with no scheme, no `//`, no backslash, no control character, no dot
 * segment and no encoded slash, backslash or dot that could climb out of /portal; and never the login page itself.
 * Anything else is null (the sign-in then goes where it always went). learn-next.spec.ts holds the open-redirect cases.
 */
const MAX = 512;

export function portalNext(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > MAX) return null;
  if (!/^\/portal(?:[/?#]|$)/.test(raw)) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f\s]/.test(raw) || raw.includes('//')) return null;
  const path = raw.split(/[?#]/)[0]!;
  if (/%(?:2f|5c|2e|00)/i.test(path)) return null;
  if (path.split('/').some((seg) => seg === '.' || seg === '..')) return null;
  if (/^\/portal\/login(?:[/?#]|$)/.test(raw)) return null;
  return raw;
}
