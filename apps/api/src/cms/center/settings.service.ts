/**
 * «إعدادات الموقع» — the tenant `site_settings` singleton (GET / PUT API.website.settings; CenterSiteSettingsDto).
 *
 * A save sends any subset with `If-Match: "<draftRev>"` (428 cms_if_match_required without it, 409 cms_stale_draft when
 * stale). Checked on the way in: the theme with checkCenterTheme() (a palette that fails WCAG AA is refused: 422
 * site_theme_contrast with the issues; a new theme without colours takes the theme's own), the canonical domain
 * (canonical.ts: a verified custom domain of this center, 422 site_canonical_invalid), the menu's custom pages and the
 * SEO image exist. Every save is audited (`site-settings`, the changed keys).
 *
 * What goes live when: the layout settings (header, footer, contact, social, SEO, 404 / 503 texts, theme, languages,
 * canonical domain) only with «نشر الموقع» (the snapshot); the catalog's visibility settings (showFees, showSeats,
 * autoPublishGroups; site:publish) are data — the refresher applies them within about a minute; «تفعيل الموقع»
 * (site:publish: it moves the staff entry) off takes the public site down at once (site_publications.published = false, epoch + purge
 * after the commit) so `/` is the staff app again — turning it on needs «نشر الموقع».
 */
import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  DEFAULT_CENTER_SITE_SETTINGS, SITE_THEMES, canPublishSite, checkCenterTheme, siteScopeForTenant,
  type CenterSiteSettingsDto, type Lang, type SiteThemeChoice, type SiteThemeKey,
} from '@ecms/shared';
import { currentTenant, currentUser, pconn, runInPlatformTx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePublications } from '../../db/platform.schema.js';
import { siteMedia, sitePages, siteSettings } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { cmsError } from '../errors.js';
import { bumpSiteEpoch } from '../site-purge.js';
import { checkCanonicalDomain } from './canonical.js';
import { assertSitePublisher, jsonChanges, siteAudit, uid } from './common.js';
import { markSiteDirtyAfterCommit } from './dirty.js';
import { siteError } from './errors.js';
import type { SettingsWriteInput } from './schemas.js';

export type SettingsRow = typeof siteSettings.$inferSelect;

/** The singleton (0013 inserts it; recreated with the defaults if it ever went missing). */
export async function loadSettings(conn: TenantConn, lock = false): Promise<SettingsRow> {
  const read = () => {
    const q = conn.select().from(siteSettings).where(eq(siteSettings.id, 1));
    return lock ? q.for('update') : q;
  };
  let [row] = await read();
  if (!row) {
    await conn.insert(siteSettings).values({ id: 1 }).onConflictDoNothing();
    [row] = await read();
  }
  return row!;
}

export function settingsDto(r: SettingsRow): CenterSiteSettingsDto {
  return {
    enabled: r.enabled, themeKey: r.themeKey, tokens: r.tokens, langs: r.langs as Lang[], header: r.header, footer: r.footer, contact: r.contact,
    social: r.social, seoDefaults: r.seoDefaults, canonicalDomain: r.canonicalDomain, notFoundText: r.notFoundText, unavailableText: r.unavailableText,
    showFees: r.showFees, showSeats: r.showSeats, autoPublishGroups: r.autoPublishGroups, poweredBy: r.poweredBy, draftRev: r.draftRev,
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** The theme's own choice (primary, accent, corner style, font pair). */
export const themeChoice = (key: SiteThemeKey): SiteThemeChoice => {
  const { primary, accent, radius, fontPair } = SITE_THEMES[key].tokens;
  return { primary, accent, radius, fontPair };
};

/** Keys whose change is live data for the refresher (the catalog's visibility). */
const DATA_KEYS = ['showFees', 'showSeats', 'autoPublishGroups'] as const;

/** Take the public site down now (after the commit): `/` is the staff app again. */
export async function unpublishSite(tenantId: number): Promise<boolean> {
  return runInPlatformTx(async (tx) => {
    const r = await tx.update(sitePublications).set({ published: false, updatedAt: sql`now()` })
      .where(and(eq(sitePublications.tenantId, tenantId), eq(sitePublications.published, true))).returning({ tenantId: sitePublications.tenantId });
    if (!r.length) return false;
    await bumpSiteEpoch(tx, siteScopeForTenant(tenantId));
    return true;
  });
}

@Injectable()
export class CenterSettingsService {
  /** GET API.website.settings */
  async get(): Promise<CenterSiteSettingsDto> {
    return settingsDto(await loadSettings(tdb()));
  }

  /** PUT API.website.settings */
  async save(ifMatch: number | null, input: SettingsWriteInput): Promise<CenterSiteSettingsDto> {
    if (ifMatch === null) throw cmsError('cms_if_match_required');
    const t = currentTenant();
    const canonical = 'canonicalDomain' in input ? await checkCanonicalDomain(pconn(), t, input.canonicalDomain) : undefined;
    let turnedOff = false;
    const row = await runInTx(async (tx) => {
      const old = await loadSettings(tx, true);
      if (old.draftRev !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: old.draftRev });
      const next: Partial<SettingsRow> = {};
      for (const [k, v] of Object.entries(input)) if (v !== undefined && k !== 'canonicalDomain') (next as Record<string, unknown>)[k] = v;
      if (canonical !== undefined) next.canonicalDomain = canonical;

      // the theme: a new theme without colours starts from its own; the palette must pass AA
      if (input.themeKey !== undefined || input.tokens !== undefined) {
        const key = input.themeKey ?? old.themeKey;
        const tokens = input.tokens ?? (input.themeKey !== undefined && input.themeKey !== old.themeKey ? themeChoice(key) : old.tokens);
        const check = checkCenterTheme(key, tokens);
        if (!check.ok) throw siteError('site_theme_contrast', { issues: check.issues });
        next.themeKey = key;
        next.tokens = tokens;
      }
      await this.checkRefs(tx, input);

      const changes = jsonChanges(settingsDto(old) as unknown as Record<string, unknown>, next as Record<string, unknown>);
      if (!Object.keys(changes).length) return old;
      // «تفعيل الموقع» moves the staff entry and (off) takes the public site down, and the catalog's visibility settings
      // go live with the next data refresh: a publisher's decisions
      if ('enabled' in changes || DATA_KEYS.some((k) => k in changes)) assertSitePublisher();
      const [saved] = await tx.update(siteSettings)
        .set({ ...next, draftRev: sql`${siteSettings.draftRev} + 1`, updatedAt: sql`now()`, updatedBy: uid() })
        .where(eq(siteSettings.id, 1)).returning();
      await siteAudit(tx, 'site-settings', 1, 'update', changes);
      if (DATA_KEYS.some((k) => k in changes)) markSiteDirtyAfterCommit(t.id, 'settings');
      turnedOff = old.enabled && saved!.enabled === false;
      return saved!;
    });
    // off: take the site down (again: a takedown that failed after an earlier save is retried by saving «off» again)
    if (turnedOff || (input.enabled === false && !row.enabled && canPublishSite(currentUser()))) await unpublishSite(t.id);
    return settingsDto(row);
  }

  /** The menu's custom pages and the SEO image must exist (422 cms_invalid_section with the paths). */
  private async checkRefs(tx: TenantConn, input: SettingsWriteInput): Promise<void> {
    const issues: { path: string; code: string }[] = [];
    const pageIds = (input.header?.nav ?? []).flatMap((n, i) => ('pageId' in n ? [{ i, id: n.pageId }] : []));
    if (pageIds.length) {
      const rows = await tx.select({ id: sitePages.id }).from(sitePages)
        .where(and(inArray(sitePages.id, pageIds.map((p) => p.id)), ne(sitePages.status, 'archived')));
      const found = new Set(rows.map((r) => r.id));
      for (const p of pageIds) if (!found.has(p.id)) issues.push({ path: `header.nav.${p.i}.pageId`, code: 'link_broken' });
    }
    const og = input.seoDefaults?.ogImageMediaId;
    if (og) {
      const [m] = await tx.select({ id: siteMedia.id }).from(siteMedia).where(and(eq(siteMedia.id, og), isNull(siteMedia.deletedAt)));
      if (!m) issues.push({ path: 'seoDefaults.ogImageMediaId', code: 'link_broken' });
    }
    if (issues.length) throw cmsError('cms_invalid_section', { issues });
  }
}

/** The defaults (tests, the starter site). */
export const DEFAULT_SETTINGS = DEFAULT_CENTER_SITE_SETTINGS;
