/**
 * Import FIRST (before test/commerce/harness.ts and anything that reads config/env): the move's transition — the console
 * on its own host AND still on the platform host (CONSOLE_ALSO_ON_PLATFORM=true, docs/PHASE7-PLAN.md R2 steps 1–3).
 */
process.env.CONSOLE_HOST = 'admin.ecms.localhost';
process.env.CONSOLE_ALSO_ON_PLATFORM = 'true';
export const CONSOLE = 'admin.ecms.localhost';
export const SITE = 'ecms.localhost';
