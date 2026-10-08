import { Module } from '@nestjs/common';

/**
 * Draft preview `GET /__preview/:token` (docs/SAAS-DESIGN.md §1.4 item 7; work package A2): stateless HMAC tokens
 * (HKDF from ECMS_SECRET_KEY; editor 5 min, share link 24 h), rendered by the same site-kit as ecms-site, with
 * `Content-Security-Policy: sandbox allow-scripts allow-popups; frame-ancestors 'self'`, X-Frame-Options SAMEORIGIN and
 * X-Robots-Tag noindex. The editor talks to the frame with @ecms/shared site/preview-protocol.ts.
 */
@Module({})
export class SitePreviewModule {}
