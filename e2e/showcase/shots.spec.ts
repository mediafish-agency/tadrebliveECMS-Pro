/**
 * Captures every shot of e2e/showcase/shots.ts in this project's view (docs/SHOWCASE.md): the scene's clock
 * (the anchor day at 10:30, Cairo), reduced motion, toasts hidden, the network settled (scripts/dev/screens.mjs), the
 * hosts and tokens presented as production's (lib/present.ts), then a PNG per shot in .tmp/showcase/shots/<view>/ and
 * an index.json beside them (key, alt, size, errors). A shot whose page logs a console error fails.
 *
 * SHOWCASE_ONLY=<prefix>[,<prefix>…] limits the run to the shots whose key starts so.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { Api } from '../helpers/door.js';
import { SHOTS, type Shot, type ShotKit } from './shots.js';
import { capture, clearHighlights, deviceOf, drawHighlights, hostUrl, langOf, openStage, sceneInstant, settle, type Host, type Role, type Stage, type View } from './lib/stage.js';
import { CENTER_URL, OUT, STAFF_PASSWORD, readFacts } from './lib/world.js';

test.describe.configure({ mode: 'serial' });

interface ShotRecord { key: string; view: View; file: string; alt: { ar: string; en: string }; width: number; height: number; errors: string[] }

const only = (process.env['SHOWCASE_ONLY'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const pick = (s: Shot) => !only.length || only.some((p) => s.key.startsWith(p));

/** A PNG's pixel size from its IHDR. */
function pngSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

test('shots', async ({ browser }, info) => {
  const view = info.project.metadata['view'] as View;
  const lang = langOf(view);
  const facts = readFacts();
  const shots = SHOTS.filter((s) => s.views.includes(view) && pick(s));
  test.skip(!shots.length, `no shot for ${view}`);
  const dir = resolve(OUT, 'shots', view);
  mkdirSync(dir, { recursive: true });
  const stages = new Map<Role, Stage & { opened?: number }>();
  let ownerApi: Api | null = null;
  let ownerAt = 0;
  /** a context is renewed after 8 minutes (the access token lives 15; a long-lived page also slows down) */
  const FRESH_MS = 8 * 60_000;
  const records: ShotRecord[] = [];
  const failures: string[] = [];
  try {
    for (const shot of shots) {
      await test.step(shot.key, async () => {
        let stage = stages.get(shot.role);
        // a learner's browser is a DEVICE of «التعلّم» (a new one counts against the student's device limit): kept
        if (stage && Date.now() - (stage.opened ?? 0) > FRESH_MS && shot.role !== 'guardian' && shot.role !== 'public' && shot.role !== 'learner') {
          await stage.ctx.close().catch(() => undefined);
          stage = undefined;
        }
        if (!stage) stages.set(shot.role, (stage = Object.assign(await openStage(browser, info, facts, shot.role), { opened: Date.now() })));
        const host: Host = shot.host ?? (shot.role === 'trial-owner' ? 'trial' : shot.role === 'fawry-owner' ? 'fawry' : shot.role === 'basic-owner' ? 'basic' : 'center');
        const kit: ShotKit = {
          page: stage.page, stage, facts, view, lang, device: deviceOf(view),
          t: (ar, en) => (lang === 'ar' ? ar : en),
          url: (path, h) => `${hostUrl(h ?? host)}${path}`,
          go: async (path, h) => {
            await stage!.page.goto(`${hostUrl(h ?? host)}${path}`);
            await settle(stage!);
          },
          settle: () => settle(stage!),
          tid: (id) => stage!.page.getByTestId(id),
          owner: async () => {
            if (ownerApi && Date.now() - ownerAt > FRESH_MS) { await ownerApi.dispose(); ownerApi = null; }
            if (!ownerApi) { ownerApi = await Api.login(CENTER_URL, facts.users.owner.login, STAFF_PASSWORD); ownerAt = Date.now(); }
            return ownerApi;
          },
          actor: (role) => facts.students[`${role}.${view}`] ?? facts.students[role] ?? 0,
        };
        stage.errors.length = 0;
        try {
          await stage.ctx.clock.setSystemTime(shot.clock === 'real' ? new Date() : sceneInstant(facts));
          if (shot.viewport) await stage.page.setViewportSize(shot.viewport);
          const path = typeof shot.path === 'function' ? shot.path(kit) : shot.path;
          await kit.go(path);
          if (shot.wait) await expect(stage.page.locator(shot.wait).first()).toBeVisible({ timeout: 30_000 });
          if (shot.prepare) await shot.prepare(kit);
          if (!shot.now) {
            await settle(stage);
            await stage.page.waitForTimeout(400);
          }
          const highlights = typeof shot.highlights === 'function' ? shot.highlights(kit) : shot.highlights ?? [];
          if (highlights.length) await drawHighlights(stage.page, highlights, lang);
          const file = resolve(dir, `${shot.key}.png`);
          const crop = typeof shot.crop === 'function' ? shot.crop(kit) : shot.crop;
          await capture(stage, file, { crop, hide: shot.hide });
          await clearHighlights(stage.page);
          records.push({ key: shot.key, view, file: `${shot.key}.png`, alt: shot.alt, ...pngSize(file), errors: [...stage.errors] });
          if (stage.errors.length) failures.push(`${shot.key}: ${stage.errors.join(' | ')}`);
        } catch (e) {
          failures.push(`${shot.key}: ${String(e).split('\n')[0]}`);
          await stage.page.screenshot({ path: resolve(OUT, 'failed', view, `${shot.key}.png`) }).catch(() => undefined);
        } finally {
          if (shot.after) await shot.after(kit).catch((e: unknown) => failures.push(`${shot.key} (after): ${String(e).split('\n')[0]}`));
          if (shot.viewport && info.project.use.viewport) await stage.page.setViewportSize(info.project.use.viewport);
        }
      });
    }
  } finally {
    for (const s of stages.values()) await s.ctx.close().catch(() => undefined);
    await (ownerApi as Api | null)?.dispose();
    const index = resolve(dir, 'index.json');
    let previous: ShotRecord[] = [];
    try { previous = JSON.parse(readFileSync(index, 'utf8')) as ShotRecord[]; } catch { /* first run */ }
    const merged = new Map(previous.map((r) => [r.key, r]));
    for (const r of records) merged.set(r.key, r);
    writeFileSync(index, JSON.stringify([...merged.values()].sort((a, b) => a.key.localeCompare(b.key)), null, 2));
  }
  expect(failures, failures.join('\n')).toEqual([]);
});
