import { Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { InventoryController } from './inventory.controller.js';
import { registerFreeLinkGuards, registerInventoryHooks } from './items.hooks.js';

/**
 * «الكتب والمذكرات» (docs/INVENTORY.md): items, stock, the reception's sales and hand-overs, pre-orders, walk-in sales,
 * returns, receiving, counts and reports; the inv-item engine hooks, and — at bootstrap, chained onto the domain's — the
 * guard that keeps a free item linked (items.hooks.ts registerFreeLinkGuards). Phase 2 (shipping, carriers) adds its own
 * module.
 */
@Module({ controllers: [InventoryController] })
export class InventoryModule implements OnModuleInit, OnApplicationBootstrap {
  onModuleInit(): void {
    registerInventoryHooks();
  }

  onApplicationBootstrap(): void {
    // after every module's onModuleInit: the group / subject / grade / teacher hooks exist, the guard wraps them
    registerFreeLinkGuards();
  }
}
