/**
 * zod 4 probes `new Function('')` when it builds its first object schema (a faster, generated parser for object
 * shapes). The SPA's CSP has no 'unsafe-eval', so the probe is refused: zod catches it, but the browser still logs a CSP
 * violation in the console (and reports it) — on the first screen that loads a zod schema (the CMS, the platform
 * settings). Jitless zod skips the probe and parses without generated code (same results). zod reads the flag from
 * `globalThis.__zod_globalConfig` when its core module loads and when each object schema is built, so main.ts imports
 * this file FIRST, before any module that imports zod — without pulling zod into the initial bundle.
 */
const g = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
(g.__zod_globalConfig ??= {}).jitless = true;

export {};
