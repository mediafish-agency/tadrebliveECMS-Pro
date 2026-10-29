/**
 * GET API.website.status (CenterSiteStatus): what the public sees right now — «تفعيل الموقع», whether `/` is the
 * website (site_publications.published), the snapshot's version / times / size, the public URL (the canonical domain
 * while it is still verified, else the `<slug>` subdomain), the media quota — plus `availability` (availability.ts:
 * a suspended or locked center's site answers the 503 page) and the live `canonicalDomain`; SEO-B: `logoIcons`.
 */
import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { CenterSiteStatus } from '@ecms/shared';
import { currentTenant, pconn, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePublications } from '../../db/platform.schema.js';
import { centerSiteAvailability } from './availability.js';
import { liveCanonical, siteUrl } from './canonical.js';
import { CenterMediaService } from './media.service.js';
import { CenterSeoService } from './seo.service.js';
import { loadSettings } from './settings.service.js';

@Injectable()
export class CenterStatusService {
  constructor(private readonly media: CenterMediaService, private readonly seo?: CenterSeoService) {}

  async status(): Promise<CenterSiteStatus> {
    const t = currentTenant();
    const conn = tdb();
    const settings = await loadSettings(conn);
    const [pub] = await pconn().select({
      version: sitePublications.version, published: sitePublications.published, hasPayload: sql<boolean>`${sitePublications.payload} is not null`, payloadBytes: sitePublications.payloadBytes,
      publishedAt: sitePublications.publishedAt, dataRefreshedAt: sitePublications.dataRefreshedAt,
    }).from(sitePublications).where(eq(sitePublications.tenantId, t.id));
    const canonical = await liveCanonical(pconn(), t.id, settings.canonicalDomain);
    return {
      enabled: settings.enabled,
      published: !!pub?.published,
      siteVersion: pub && pub.version > 0 ? pub.version : null,
      publishedAt: pub?.publishedAt?.toISOString() ?? null,
      dataRefreshedAt: pub?.dataRefreshedAt?.toISOString() ?? null,
      payloadBytes: pub?.hasPayload ? pub.payloadBytes : null,
      url: siteUrl(t, canonical),
      media: await this.media.quota(conn),
      availability: centerSiteAvailability(t),
      canonicalDomain: canonical,
      // SEO-B: the logo's icons (the builder makes missing ones before a publish)
      ...(this.seo ? await this.seo.logoIconsState(conn) : {}),
    };
  }
}
