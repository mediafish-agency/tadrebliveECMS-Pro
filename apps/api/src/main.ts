import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import './db/pg.js';
import { AppModule } from './app.module.js';
import { env, isProd } from './config/env.js';
import { configureApp } from './core/http/app-setup.js';

async function bootstrap() {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    // app.close() destroys open sockets: live notification streams (SSE) never hold a deploy / restart back
    forceCloseConnections: true,
    // JSON lines in production (journald), with request ids added by the tenancy middleware / exception filter
    logger: new ConsoleLogger({ json: isProd(), prefix: 'ecms' }),
  });
  configureApp(app); // trust proxy (loopback), helmet, cookies, 1 MB JSON, shutdown hooks (close all pools)
  const log = new Logger('process');
  process.on('unhandledRejection', (err) => log.error({ msg: 'unhandledRejection', err: err instanceof Error ? err.stack : String(err) }));
  await app.listen(e.PORT, e.BIND);
  log.log(`ECMS API listening on ${e.BIND}:${e.PORT} (platform host ${e.PLATFORM_HOST})`);
}

void bootstrap();
