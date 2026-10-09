/**
 * What the draft preview renders (docs/SAAS-DESIGN.md §1.4 item 7): a page's CURRENT draft (each autosave reloads the
 * frame with the same token), the drafts of the globals (falling back to their published values), the public plans with
 * their active prices, the site settings (brand, signup mode, lifecycle, analytics switch: never a secret) and every
 * media item the page and the globals reference — handed to the site-kit seam `renderPreviewDocument()`, the same
 * renderer ecms-site uses for live pages. The page's public path (never /__preview/…) is what canonical, hreflang and
 * the active menu item derive from.
 */
import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  DEFAULT_PLATFORM_SETTINGS, SAAS_CURRENCY, SAAS_VAT_RATE, parsePlatformSetting,
  type CmsGlobalKey, type Lang, type PlatformSettingKey, type PlatformSettings, type SaasPlansResponse, type SaasPublicPlan,
} from '@ecms/shared';
import { draftMeta } from '../cms/pages.service.js';
import { storedPageDoc } from '../cms/schemas.js';
import { CMS_GLOBAL_SCHEMAS } from '../cms/globals-schema.js';
import { cmsPagePath, localizedPath } from '../cms/paths.js';
import { env, isProd } from '../config/env.js';
import { publicUrl } from '../core/tenancy/host.js';
import type { PlatformConn } from '../db/types.js';
import { cmsGlobals, cmsMedia, cmsPages, platformSettings, saasPlanPrices, saasPlans } from '../db/platform.schema.js';
import type { PreviewRenderInput, SiteGlobalsView, SiteMediaView, SiteSettingsView } from '../site-kit/api.js';

const GLOBAL_VIEW_KEYS: Record<keyof SiteGlobalsView, CmsGlobalKey> = {
  nav: 'nav', footer: 'footer', seoDefaults: 'seo_defaults', announcement: 'announcement', consentTexts: 'consent_texts', contact: 'contact', social: 'social',
};

/** Every `mediaId` / `ogImageMediaId` in a JSON value. */
export function referencedMediaIds(value: unknown, out = new Set<number>()): Set<number> {
  if (Array.isArray(value)) for (const v of value) referencedMediaIds(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if ((k === 'mediaId' || k === 'ogImageMediaId') && typeof v === 'number' && Number.isInteger(v) && v > 0) out.add(v);
      else referencedMediaIds(v, out);
    }
  }
  return out;
}

/** The public plans with their active prices (GET API.saas.plans), in plan order. */
export async function loadPublicPlans(conn: PlatformConn): Promise<SaasPlansResponse> {
  const plans = await conn.select().from(saasPlans).where(and(eq(saasPlans.isPublic, true), eq(saasPlans.active, true))).orderBy(asc(saasPlans.sort), asc(saasPlans.id));
  const prices = plans.length
    ? await conn.select().from(saasPlanPrices).where(and(inArray(saasPlanPrices.planId, plans.map((p) => p.id)), eq(saasPlanPrices.active, true)))
    : [];
  const out: SaasPublicPlan[] = plans.map((p) => ({
    code: p.code, name: p.name, tagline: p.tagline, features: p.features, highlight: p.highlight, trialDays: p.trialDays,
    prices: prices.filter((x) => x.planId === p.id).sort((a, b) => a.period.localeCompare(b.period))
      .map((x) => ({ period: x.period, amountGross: x.amountGross, currency: x.currency })),
  }));
  return { plans: out, vatRate: SAAS_VAT_RATE, currency: SAAS_CURRENCY };
}

/** The settings a site page reads (defaults for rows not written yet). */
export async function loadSiteSettings(conn: PlatformConn): Promise<SiteSettingsView> {
  const keys: PlatformSettingKey[] = ['brand', 'signup', 'lifecycle', 'analytics'];
  const rows = await conn.select().from(platformSettings).where(inArray(platformSettings.key, keys));
  const get = <K extends 'brand' | 'signup' | 'lifecycle' | 'analytics'>(k: K): PlatformSettings[K] =>
    (parsePlatformSetting(k, rows.find((r) => r.key === k)?.value) ?? DEFAULT_PLATFORM_SETTINGS[k]) as PlatformSettings[K];
  const analytics = get('analytics');
  return {
    brand: get('brand'),
    signupMode: get('signup').mode,
    lifecycle: get('lifecycle'),
    collect: (analytics.ga4Enabled && !!analytics.ga4Id) || (analytics.metaEnabled && !!analytics.pixelId),
  };
}

@Injectable()
export class PreviewService {
  /** The seam's input for page `pageId` in `lang` (null when the page does not exist). */
  async input(conn: PlatformConn, pageId: number, langWanted: Lang | null): Promise<PreviewRenderInput | null> {
    const [page] = await conn.select().from(cmsPages).where(eq(cmsPages.id, pageId));
    if (!page) return null;
    const meta = draftMeta(page);
    const lang: Lang = langWanted === 'en' && meta.langs.includes('en') ? 'en' : 'ar';
    const doc = storedPageDoc(page.draft).doc;

    const globalRows = await conn.select().from(cmsGlobals);
    const globals = {} as Record<keyof SiteGlobalsView, unknown>;
    for (const [view, key] of Object.entries(GLOBAL_VIEW_KEYS) as [keyof SiteGlobalsView, CmsGlobalKey][]) {
      const row = globalRows.find((r) => r.key === key);
      const draft = row ? CMS_GLOBAL_SCHEMAS[key].safeParse(row.draft) : null;
      const published = row?.published ? CMS_GLOBAL_SCHEMAS[key].safeParse(row.published) : null;
      globals[view] = draft?.success ? draft.data : published?.success ? published.data : null;
    }

    const ids = referencedMediaIds(globals, referencedMediaIds(doc));
    const mediaRows = ids.size
      ? await conn.select().from(cmsMedia).where(and(inArray(cmsMedia.id, [...ids]), isNull(cmsMedia.deletedAt)))
      : [];
    const media = new Map<number, SiteMediaView>(mediaRows.map((m) => [m.id, {
      id: m.id, mime: m.mime, width: m.width, height: m.height, variants: m.variants, ogVariant: m.ogVariant ?? null, alt: m.alt, focal: m.focal ?? null,
    }]));

    const path = cmsPagePath(page.kind, meta.slug) ?? '/';
    return {
      preview: true, csp: 'preview', lang, path: localizedPath(path, lang),
      origin: publicUrl(env().PLATFORM_HOST, isProd(), env().DEV_WEB_PORT),
      page: { id: page.id, slug: meta.slug, kind: page.kind, title: meta.title, langs: meta.langs, doc, legalVersion: meta.legalVersion, publishedAt: null },
      globals: globals as unknown as SiteGlobalsView,
      plans: await loadPublicPlans(conn),
      settings: await loadSiteSettings(conn),
      media,
    };
  }
}
