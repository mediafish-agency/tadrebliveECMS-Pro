import { Controller, Get, Module } from '@nestjs/common';

@Controller('api/public')
export class HealthController {
  @Get('health')
  health() {
    return { ok: true, at: new Date().toISOString() };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
