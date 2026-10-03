import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { getHooks } from '../../src/registry/hooks.js';
import { GroupsModule } from '../../src/modules/groups/groups.module.js';
import { AttendanceModule } from '../../src/modules/attendance/attendance.module.js';
import { BillingModule } from '../../src/modules/billing/billing.module.js';
import { DashboardModule } from '../../src/modules/dashboard/dashboard.module.js';
import { BillingController } from '../../src/modules/billing/billing.controller.js';

describe('domain Nest modules', () => {
  it('compile, expose their controllers and register the hooks on init', async () => {
    const mod = await Test.createTestingModule({ imports: [GroupsModule, AttendanceModule, BillingModule, DashboardModule] }).compile();
    await mod.init();
    expect(mod.get(BillingController)).toBeInstanceOf(BillingController);
    for (const model of ['student', 'teacher', 'group', 'enrollment']) expect(getHooks(model).beforeCreate, model).toBeTypeOf('function');
    expect(getHooks('student').afterImportRow).toBeTypeOf('function');
    expect(getHooks('group').afterUpdate).toBeTypeOf('function');
    await mod.close();
  });
});
