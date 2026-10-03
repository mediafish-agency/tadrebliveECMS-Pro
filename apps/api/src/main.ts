import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import './db/pg.js';
import { AppModule } from './app.module.js';
import { env, isProd } from './config/env.js';

async function bootstrap() {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    logger: new ConsoleLogger({ json: isProd(), prefix: 'ecms' }),
  });
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();
  process.on('unhandledRejection', (err) => console.error('unhandledRejection', err));
  await app.listen(e.PORT, e.BIND);
}

void bootstrap();
