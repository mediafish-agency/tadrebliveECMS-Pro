import { Module, type OnModuleInit } from '@nestjs/common';
import { InventoryController } from './inventory.controller.js';
import { registerInventoryHooks } from './items.hooks.js';

/**
 * «الكتب والمذكرات» (docs/INVENTORY.md): items, stock, the reception's sales and hand-overs, pre-orders, walk-in sales,
 * returns, receiving, counts and reports; the inv-item engine hooks. Phase 2 (shipping, carriers) adds its own module.
 */
@Module({ controllers: [InventoryController] })
export class InventoryModule implements OnModuleInit {
  onModuleInit(): void {
    registerInventoryHooks();
  }
}
