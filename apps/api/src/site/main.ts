/**
 * ecms-site — the public-site renderer (docs/SAAS-DESIGN.md §1.1, §1.2, §1.4, §8.2; work package S1). A second Node
 * process built from apps/api (`npm run build:site` → dist/site/main.js; systemd unit ecms-site, SITE_PORT on loopback).
 * It reads only PUBLISHED data from ecms_platform with the SELECT-only role (SITE_DATABASE_URL), renders with
 * apps/api/src/site-kit, and never opens a tenant pool or loads Nest.
 *
 * Entry point only (always starts the server): the handler is site/server.ts.
 * Contracts: @ecms/shared site/dto.ts (headers, SitePurgeRequest), site/paths.ts (SITE_INTERNAL_PATHS).
 */
import { env } from '../config/env.js';
import { createSiteServer } from './server.js';

const e = env();
const server = createSiteServer();
server.listen(e.SITE_PORT, e.BIND, () => console.log(JSON.stringify({ level: 'info', msg: `ecms-site listening on ${e.BIND}:${e.SITE_PORT}` })));
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
