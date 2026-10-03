/**
 * Every environment knob of the e2e suite, in one place.
 *
 *   E2E_BASE_URL          center under test for the smoke suite      (default http://demo.ecms.localhost:4300)
 *   PROD_BASE_URL         alias of E2E_BASE_URL (G3 production smoke)
 *   E2E_PLATFORM_URL      platform console                            (default http://ecms.localhost:4300)
 *   E2E_PLATFORM_EMAIL    platform super-admin login                  (full flow)
 *   E2E_PLATFORM_PASSWORD platform super-admin password               (full flow)
 *   E2E_LOGIN             center user (mobile or username)            (smoke)
 *   E2E_PASSWORD          center user password                        (smoke)
 *   E2E_SMOKE_SEARCH      text the smoke test searches for            (default «محمد»)
 */
const read = (name: string): string | undefined => {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
};

const stripSlash = (url: string): string => url.replace(/\/+$/, '');

export const ENV = {
  baseUrl: stripSlash(read('E2E_BASE_URL') ?? read('PROD_BASE_URL') ?? 'http://demo.ecms.localhost:4300'),
  platformUrl: stripSlash(read('E2E_PLATFORM_URL') ?? 'http://ecms.localhost:4300'),
  platformEmail: read('E2E_PLATFORM_EMAIL'),
  platformPassword: read('E2E_PLATFORM_PASSWORD'),
  login: read('E2E_LOGIN'),
  password: read('E2E_PASSWORD'),
  smokeSearch: read('E2E_SMOKE_SEARCH') ?? 'محمد',
  isCI: Boolean(read('CI')),
} as const;

/**
 * A center lives on `<slug>.<platform host>` with the platform's scheme and port,
 * e.g. slug `e2e-abc` + `http://ecms.localhost:4300` → `http://e2e-abc.ecms.localhost:4300`.
 */
export function centerUrl(slug: string, platformUrl: string = ENV.platformUrl): string {
  const url = new URL(platformUrl);
  url.hostname = `${slug}.${url.hostname}`;
  return stripSlash(url.toString());
}
