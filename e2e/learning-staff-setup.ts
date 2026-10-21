/**
 * OWNER: L-W2 (shared with L-W3's portal-learn* suites). Setup and checks for the «التعلّم» e2e:
 *  - `learningCenter(page)`: the center under test. With E2E_LRN_CENTER (+ E2E_LRN_LOGIN / E2E_LRN_PASSWORD) an existing
 *    center whose platform setting `learning` already lists it; otherwise the platform admin (E2E_PLATFORM_EMAIL /
 *    E2E_PLATFORM_PASSWORD) creates a fresh center in the console and lists it in the `learning` (and `portal`) setting
 *    through the console API — the way the other suites provision theirs.
 *  - `axeCheck(page, label)`: axe-core 4.14 (WCAG 2.0–2.2 A/AA + best practice), the same engine and tags as
 *    scripts/test/axe.mjs (npm's cache via `npx --yes --package=axe-core@4.14.0`, or AXE_CORE); returns the serious /
 *    critical violations (the suites expect none).
 *  - `watchErrors(ctx, into)`: console errors and page errors of every page of a context.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { API, type CreateTenantResponse, type PlatformSettingDto, type ProvisionStatus } from '@ecms/shared';
import { PlatformApi } from './helpers/access.js';
import { loginAs } from './helpers/auth.js';
import { ENV, centerUrl } from './helpers/env.js';
import { uniqueCenter } from './helpers/platform.js';

export interface LearningCenter {
  url: string;
  login: string;
  password: string;
  tenantId: number | null;
}

const read = (n: string): string | undefined => process.env[n]?.trim() || undefined;

/** the console: the platform host, or its own host (Phase 7: E2E_CONSOLE_URL) — as the cart suites read it */
export const consoleUrl = (): string => (read('E2E_CONSOLE_URL') ?? ENV.platformUrl).replace(/\/+$/, '');

/** Lists `tenantId` in a platform setting of the `{allCenters, tenantIds}` shape (learning, portal). */
export async function listInSetting(platform: PlatformApi, key: 'learning' | 'portal', tenantId: number): Promise<void> {
  const cur = await platform.call<PlatformSettingDto>('GET', API.platform.settings(key));
  const v = cur.value as unknown as { tenantIds?: number[] };
  if (v.tenantIds?.includes(tenantId)) return;
  await platform.call('PUT', API.platform.settings(key), { value: { ...v, tenantIds: [...(v.tenantIds ?? []), tenantId] }, version: cur.version });
}

/** The platform admin's console API (E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD). */
export async function platformApi(page: Page): Promise<PlatformApi> {
  expect(ENV.platformEmail && ENV.platformPassword, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD').toBeTruthy();
  const auth = await loginAs(page, consoleUrl(), ENV.platformEmail!, ENV.platformPassword!);
  return new PlatformApi(page.request, new URL(consoleUrl()).origin, auth.accessToken);
}

/** The center under test (see the header). */
export async function learningCenter(page: Page, opts: { portal?: boolean } = {}): Promise<LearningCenter> {
  const given = read('E2E_LRN_CENTER');
  if (given) return { url: given.replace(/\/+$/, ''), login: read('E2E_LRN_LOGIN') ?? '', password: read('E2E_LRN_PASSWORD') ?? '', tenantId: Number(read('E2E_LRN_TENANT_ID')) || null };
  const platform = await platformApi(page);
  const slug = uniqueCenter().slug;
  const phone = `010${String(Date.now()).slice(-8)}`;
  const password = 'Lrn-e2e-Owner-2026';
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, { slug, nameAr: 'مركز النور التعليمي', ownerName: 'أ. أحمد سالم', ownerPhone: phone, ownerPassword: password });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  await listInSetting(platform, 'learning', r.tenantId);
  if (opts.portal !== false) await listInSetting(platform, 'portal', r.tenantId);
  return { url: centerUrl(slug), login: r.ownerLogin, password, tenantId: r.tenantId };
}

let axeSource: string | null = null;
function axe(): string {
  if (axeSource) return axeSource;
  const given = read('AXE_CORE');
  if (given && existsSync(given)) return (axeSource = readFileSync(given, 'utf8'));
  const r = spawnSync('npx', ['--yes', '--package=axe-core@4.14.0', '--', 'node', '-e',
    "const p=process.env.PATH.split(require('path').delimiter).find((x)=>x.includes('_npx'));process.stdout.write(require('path').resolve(p,'..','axe-core','axe.min.js'))"],
  { encoding: 'utf8', timeout: 120_000 });
  const file = r.stdout.trim();
  if (r.status !== 0 || !existsSync(file)) throw new Error(`axe-core not found (set AXE_CORE): ${r.stderr}`);
  return (axeSource = readFileSync(file, 'utf8'));
}

export interface AxeViolation { id: string; impact: string | null; help: string; targets: string[]; html: string[] }

/**
 * The app chrome around a feature's page (the staff top bar and side bar, F1's): left out of a feature's axe run — its
 * findings belong to the shell's owner (known: the top bar's brand link names «<center> — الرئيسية» while showing only
 * the monogram in English, label-content-name-mismatch; reported to the lead).
 */
export const SHELL_CHROME = ['ecms-topbar', 'ecms-sidebar'];

/** axe-core on the page now: the serious / critical violations (moderate / minor are logged). */
export async function axeCheck(page: Page, label: string, exclude: string[] = SHELL_CHROME): Promise<AxeViolation[]> {
  await page.evaluate(() => document.fonts.ready);
  // let dialogs and transitions settle (axe measures contrast on what is painted)
  await page.waitForFunction(() => [...document.querySelectorAll('tui-dialog, [role="dialog"]')].every((d) => getComputedStyle(d).opacity === '1'), undefined, { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(250);
  if (!(await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe !== 'undefined'))) await page.evaluate(axe());
  const violations = await page.evaluate(async (exclude) => {
    const r = await (window as unknown as { axe: { run(d: unknown, o: unknown): Promise<{ violations: { id: string; impact: string | null; help: string; nodes: { target: string[]; html: string }[] }[] }> } })
      .axe.run({ exclude: exclude.filter((sel) => document.querySelector(sel)).map((sel) => [sel]) }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')), html: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 240)) }));
  }, exclude);
  const minor = violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical');
  if (minor.length) console.log(`axe ${label}: ${minor.map((v) => `${v.id} (${v.impact})`).join(', ')}`);
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

export function watchErrors(ctx: BrowserContext, into: string[], ignore: RegExp[] = []): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error' && !ignore.some((re) => re.test(m.text()))) into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** No horizontal scroll at the current width (390 px first). */
export async function expectNoSideScroll(page: Page, label: string): Promise<void> {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${label}: horizontal overflow (px)`).toBeLessThanOrEqual(1);
}
