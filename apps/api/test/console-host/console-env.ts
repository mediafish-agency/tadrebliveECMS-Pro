/**
 * Import FIRST (before test/commerce/harness.ts and anything that reads config/env): the console on its own host, as
 * the local door runs it — CONSOLE_HOST=admin.ecms.localhost, the transition flag off (the move done).
 */
process.env.CONSOLE_HOST = 'admin.ecms.localhost';
process.env.CONSOLE_ALSO_ON_PLATFORM = 'false';
export const CONSOLE = 'admin.ecms.localhost';
export const SITE = 'ecms.localhost';
