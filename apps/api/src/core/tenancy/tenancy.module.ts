import { Global, Injectable, type MiddlewareConsumer, Module, type NestModule, type OnApplicationShutdown, RequestMethod } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { closePlatformDb } from '../../db/platform-db.js';
import { TenantPools, tenantPools } from '../../db/tenant-pools.js';
import { AllExceptionsFilter } from '../http/all-exceptions.filter.js';
import { TenancyMiddleware } from './tenancy.middleware.js';
import { TenantResolver } from './tenant-resolver.service.js';

/** Closes every tenant pool and the platform pool on shutdown (app.enableShutdownHooks()). */
@Injectable()
export class DbLifecycle implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await tenantPools().closeAll();
    await closePlatformDb();
  }
}

/**
 * Global: host → context middleware on every route, the ApiError exception filter and the shared
 * TenantResolver / TenantPools (other modules inject them, e.g. to invalidate the host cache).
 */
@Global()
@Module({
  providers: [
    TenantResolver,
    { provide: TenantPools, useFactory: tenantPools },
    DbLifecycle,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
  exports: [TenantResolver, TenantPools],
})
export class TenancyModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TenancyMiddleware).forRoutes({ path: '{*splat}', method: RequestMethod.ALL });
  }
}
