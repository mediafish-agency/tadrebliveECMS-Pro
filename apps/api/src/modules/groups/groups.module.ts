import { Module, type OnModuleInit } from '@nestjs/common';
import { GroupsController } from './groups.controller.js';
import { registerDomainHooks } from './domain-hooks.js';

/**
 * OWNER: A4. Groups, enrollment and session generation + the domain hooks the generic engine and
 * import call (student/teacher/group codes, NID auto-fill, capacity, plans, sessions).
 */
@Module({ controllers: [GroupsController] })
export class GroupsModule implements OnModuleInit {
  onModuleInit(): void {
    registerDomainHooks();
  }
}
