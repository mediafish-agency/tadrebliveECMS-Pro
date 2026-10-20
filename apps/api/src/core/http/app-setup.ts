/** Express-level setup shared by main.ts and the integration tests. */
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage } from 'node:http';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { WA_HOOK_PATH_PREFIX } from '@ecms/shared';
import { drainOnClose } from './drain.js';
import { portalResponseHeaders } from './portal-headers.js';
import { cardBodyParser, cartNoStore } from '../../commerce/billing/orders/pci.js';

export function configureApp(app: NestExpressApplication): NestExpressApplication {
  // Caddy runs on the same box: trust X-Forwarded-* only from loopback (req.hostname / req.ip).
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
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
