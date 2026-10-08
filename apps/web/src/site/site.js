// @ts-check
/**
 * site.js — the only script of the public sites (docs/SAAS-DESIGN.md §1.6). OWNER: S1.
 * Plain JavaScript checked by `tsc -p tsconfig.site.json` (allowJs + checkJs): Angular CLI `scripts` entries are not
 * compiled from TypeScript. Built as a global, NOT injected entry (angular.json: bundleName "site", inject: false);
 * ecms-site links it as /site.js?v=<sha8>. No inline script anywhere (CSP): the page configuration is the
 * `<script type="application/json" id="ecms-site">` block (@ecms/shared site/dto.ts SiteClientConfig).
 * p1-0 skeleton: reads the configuration; the consent banner, the collect relay and Core Web Vitals come with S1.
 */
(() => {
  /** @typedef {{ v: 1, lang: 'ar' | 'en', hostKind: 'platform' | 'center', pageType: string, consent: { version: number }, collect: boolean, rumSample: number }} SiteClientConfig */

  /** @returns {SiteClientConfig | null} */
  function readConfig() {
    const el = document.getElementById('ecms-site');
    if (!el || !el.textContent) return null;
    try {
      const value = JSON.parse(el.textContent);
      return value && value.v === 1 ? /** @type {SiteClientConfig} */ (value) : null;
    } catch {
      return null;
    }
  }

  const config = readConfig();
  if (config) document.documentElement.dataset['ecmsSite'] = config.pageType;
})();
