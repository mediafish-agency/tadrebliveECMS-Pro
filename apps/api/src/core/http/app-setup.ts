/** Express-level setup shared by main.ts and the integration tests. */
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { drainOnClose } from './drain.js';
import { portalResponseHeaders } from './portal-headers.js';

export function configureApp(app: NestExpressApplication): NestExpressApplication {
  // Caddy runs on the same box: trust X-Forwarded-* only from loopback (req.hostname / req.ip).
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  // the portal's answers: no-store + noindex, errors included (portal-headers.ts, Phase 4)
  app.use(portalResponseHeaders);
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();
  // app.close() waits for the requests in flight, never for idle keep-alive connections (see drain.ts)
  drainOnClose(app.getHttpServer());
  return app;
}
