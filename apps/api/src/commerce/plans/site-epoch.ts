/**
 * The renderer's cache epoch (`site_state`, docs/SAAS-DESIGN.md §1.4): plan and price changes bump the platform scope
 * IN the writing transaction, so ecms-site — which polls the epoch every 15 s — sees the new number only together with
 * the new data; the purge (POST 127.0.0.1:SITE_PORT/__site/purge {scope, epoch} with the X-ECMS-Site-Key) is queued for
 * after the commit and never sent after a rollback. One implementation for every writer: the CMS's
 * `bumpSiteEpoch()` (cms/site-purge.ts).
 */
export { bumpSiteEpoch } from '../../cms/site-purge.js';
