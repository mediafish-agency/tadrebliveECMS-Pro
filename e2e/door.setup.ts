/**
 * The front-door project's setup (playwright.config.ts): the door answers like production's M1.0 state, the e2e
 * platform owner signs in, and the e2e DB's rate-limit history is moved back a day (e2e/helpers/stack.sh
 * reset-limits), so the suites can run again within the hour. Start the stack first: `e2e/helpers/stack.sh up`.
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as setup } from '@playwright/test';
import { API, SITE_RENDERER_HEADER, SITE_RENDERER_VALUE, type BootResponse } from '@ecms/shared';
import { DOOR, ownerApi } from './helpers/door.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

setup('the front door answers, the e2e owner signs in', async ({ request }) => {
  const home = await request.get(`${DOOR.url}/`, { failOnStatusCode: false }).catch((e: unknown) => {
    throw new Error(`the front door ${DOOR.url} does not answer (${String(e)}): run e2e/helpers/stack.sh up (docs/QA.md)`);
  });
  expect(home.status(), `${DOOR.url}/`).toBe(200);
  expect(home.headers()[SITE_RENDERER_HEADER.toLowerCase()], `${SITE_RENDERER_HEADER} at ${DOOR.url}/ (the M1.0 state)`).toBe(SITE_RENDERER_VALUE);

  try {
    const out = execFileSync('bash', [resolve(ROOT, 'e2e/helpers/stack.sh'), 'reset-limits'], { encoding: 'utf8', timeout: 30_000 });
    console.log(out.trim());
  } catch (e) {
    console.warn(`stack.sh reset-limits failed (the suites still run; a third run within the hour may meet the API's per-IP limits): ${String(e)}`);
  }

  // Phase 7: the stack and the suites agree on the console's host (stack.sh and door.ts read E2E_CONSOLE_HOST alike)
  const boot = async (origin: string) => (await (await request.get(`${origin}${API.boot}`)).json()) as BootResponse;
  if (DOOR.consoleHost) {
    expect((await boot(DOOR.consoleOrigin)).surface, `${DOOR.consoleOrigin} boots as the console (CONSOLE_HOST=${DOOR.consoleHost})`).toBe('console');
    expect((await boot(DOOR.url)).surface, `${DOOR.url} is the marketing host`).toMatch(/^(site|both)$/);
  } else {
    expect((await boot(DOOR.url)).surface ?? 'both', `${DOOR.url} serves the console under /admin (E2E_CONSOLE_HOST=off)`).toBe('both');
  }

  const owner = await ownerApi();
  expect(owner.auth.user.kind).toBe('platform');
});
