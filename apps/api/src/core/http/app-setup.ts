/** Express-level setup shared by main.ts and the integration tests. */
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage } from 'node:http';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { WA_HOOK_PATH_PREFIX } from '@ecms/shared';
import { drainOnClose } from './drain.js';
import { mobileCors, type CorsHostResolver } from './cors.js';
import { portalResponseHeaders } from './portal-headers.js';
import { cardBodyParser, cartNoStore } from '../../commerce/billing/orders/pci.js';
import { TenantResolver } from '../tenancy/tenant-resolver.service.js';

export function configureApp(app: NestExpressApplication): NestExpressApplication {
  // Caddy runs on the same box: trust X-Forwarded-* only from loopback (req.hostname / req.ip).
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  // the «ECMS Pro» app's CORS (Phase 8, P8-A1; cors.ts): FIRST, so every later answer (errors included) carries it — only
  // for the app's origins on a host the platform setting `apps` lists; nothing changes anywhere else
  let resolver: CorsHostResolver | null | undefined;
  app.use(mobileCors(() => (resolver ??= tenantResolverOf(app))));
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  // the portal's answers: no-store + noindex, errors included (portal-headers.ts, Phase 4)
  app.use(portalResponseHeaders);
  // Meta's WhatsApp webhook (Phase 5): its payloads can be up to 3 MB (a batch of up to 1000 updates), so its path
  // alone takes up to 4 MB (R5; anything else stays at 1 MB) — read as RAW bytes, never parsed before the HMAC is checked
  // (wa-hook.service.ts parses them itself once the signature holds: a forged body costs no JSON parsing).
  app.use(WA_HOOK_PATH_PREFIX, express.raw({
    type: () => true, limit: '4mb', verify: (req: IncomingMessage & { rawBody?: Buffer }, _res, buf: Buffer) => { if (Buffer.isBuffer(buf)) req.rawBody = buf; },
  }));
  // cart payments (docs/PCI.md): the card / card-add / wallet routes' own JSON parser — 4 KB, no `verify`, so no rawBody
  // copy of their bodies ever exists (since v1.3 no card data is meant to reach ECMS at all: defence in depth); fixed
  // answers for a bad body — and no-store on every cart answer. Both BEFORE the global parser (pci.ts)
  app.use(cardBodyParser);
  app.use(cartNoStore);
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();
  // app.close() waits for the requests in flight, never for idle keep-alive connections (see drain.ts)
  drainOnClose(app.getHttpServer());
  return app;
}

/** The app's TenantResolver for the CORS rule; null when the module tree has none (some test apps). */
function tenantResolverOf(app: NestExpressApplication): CorsHostResolver | null {
  try {
    const r = app.get(TenantResolver, { strict: false }) as unknown as Partial<CorsHostResolver> | undefined;
    return r && typeof r.resolve === 'function' ? (r as CorsHostResolver) : null;
  } catch {
    return null;
  }
}
