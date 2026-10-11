/**
 * «إنشاء موقع مبدئي» and the theme picked in its dialog (Q3-B5; integration, a throw-away `a5` center):
 *  - a center with no pages whose site settings were saved before (a 404 text): the theme picked IS applied — the
 *    starter writes every page itself, nothing of the old look is kept (it was silently ignored);
 *  - the theme already saved, picked again: the center's own colours / corners / font stay;
 *  - pages exist and are kept: the theme stays as it is, unless the drafts are replaced too («استبدال مسودات الصفحات
 *    الموجودة أيضًا», `overwrite`).
 */
import '../cms/cms-test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { SITE_THEMES } from '@ecms/shared';
import { openSiteTestEnv, asUser, type Center } from './fixtures.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { generateStarterSite } from '../../src/cms/center/starter.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const settings = new CenterSettingsService();
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const starter = (themeKey: 'signal' | 'academic' | 'fresh' | 'minimal', overwrite = false) =>
  generateStarterSite({ tenant: c.tenant, db: c.db, platformDb: env.platform }, { themeKey, overwrite });
const OWN = { primary: '#7A1F5C', accent: '#1F5C7A', radius: 'l', fontPair: 'tajawal' } as const;

afterAll(async () => {
  await env.end();
});

describe.skipIf(!env.up)('the starter site applies the theme picked', () => {
  it('no pages, settings saved before: the picked theme is applied; picked again, the center\'s own choices stay', async () => {
    expect(((await c.db.execute(sql`select count(*)::int as n from site_pages`)).rows[0] as { n: number }).n).toBe(0);
    const before = await asAdmin(() => settings.get());
    await asAdmin(() => settings.save(before.draftRev, { notFoundText: { ar: 'هذه الصفحة غير موجودة في موقع المركز.', en: '' } }));
    const first = await starter('fresh');
    expect(first.created).toHaveLength(7);
    const s1 = await asAdmin(() => settings.get());
    expect(s1.themeKey).toBe('fresh');
    expect(s1.tokens.primary).toBe(SITE_THEMES.fresh.tokens.primary);
    expect(s1.notFoundText.ar).toBe('هذه الصفحة غير موجودة في موقع المركز.');

    // the center chooses its own colours, then deletes its pages and starts again with the SAME theme
    await asAdmin(() => settings.save(s1.draftRev, { tokens: OWN }));
    await c.db.execute(sql`delete from site_pages`);
    await starter('fresh');
    const s2 = await asAdmin(() => settings.get());
    expect(s2.themeKey).toBe('fresh');
    expect(s2.tokens).toEqual(OWN);
  });

  it('pages kept: the theme stays unless their drafts are replaced too', async () => {
    const kept = await starter('academic');
    expect(kept.created).toEqual([]);
    expect((await asAdmin(() => settings.get())).themeKey).toBe('fresh');
    const replaced = await starter('academic', true);
    expect(replaced.created).toHaveLength(7);
    const s = await asAdmin(() => settings.get());
    expect(s.themeKey).toBe('academic');
    expect(s.tokens.primary).toBe(SITE_THEMES.academic.tokens.primary);
  });
});
