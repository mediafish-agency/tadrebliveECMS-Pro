/**
 * The «اشتراك المركز» access tags of Phase 2 (auth/decorators.ts; docs/SAAS-DESIGN.md §4.3): ONE metadata key whose
 * value names the tag, on a handler or a controller (the handler wins, as Reflector.getAllAndOverride reads it), and a
 * key under ROUTE_META_PREFIX so the route inventory lists every tagged route as `access="…"`. B2's
 * SubscriptionAccessGuard reads exactly this key.
 */
import 'reflect-metadata';
import { Controller, Get, Post } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ACCESS_TAG, AllowReadOnly, BillingAccess, ROUTE_META_PREFIX, ReadOnlySafe } from '../../src/auth/decorators.js';

@BillingAccess()
@Controller('api/x')
class Tagged {
  @Get()
  view(): void {}

  @Post('search')
  @ReadOnlySafe()
  search(): void {}

  @Post('me')
  @AllowReadOnly()
  me(): void {}
}

const handler = (name: keyof Tagged) => Tagged.prototype[name] as unknown as object;

describe('access tags', () => {
  it('write one key under the inventory prefix: read | read_only | billing', () => {
    expect(ACCESS_TAG.startsWith(ROUTE_META_PREFIX)).toBe(true);
    expect(Reflect.getMetadata(ACCESS_TAG, handler('search'))).toBe('read');
    expect(Reflect.getMetadata(ACCESS_TAG, handler('me'))).toBe('read_only');
    expect(Reflect.getMetadata(ACCESS_TAG, Tagged)).toBe('billing');
  });
  it('a handler tag overrides the controller tag; an untagged handler inherits it', () => {
    const effective = (name: keyof Tagged) => Reflect.getMetadata(ACCESS_TAG, handler(name)) ?? Reflect.getMetadata(ACCESS_TAG, Tagged);
    expect(effective('view')).toBe('billing');
    expect(effective('search')).toBe('read');
  });
});
