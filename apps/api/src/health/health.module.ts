import { Controller, Get, Module } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { AnyHost, Public, SiteSafe } from '../auth/decorators.js';

/** Deploy health check (Caddy-local and the release script). Runs in the 'public' context (no host lookup). */
@Controller('api/public')
export class HealthController {
  @Public()
  @AnyHost()
  @SiteSafe()
  @SkipThrottle()
  @Get('health')
  health(): { ok: true; at: string } {
    return { ok: true, at: new Date().toISOString() };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
