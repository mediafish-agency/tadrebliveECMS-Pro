import { Module } from '@nestjs/common';
import { TenancyModule } from './core/tenancy/tenancy.module.js';
import { AuthModule } from './auth/auth.module.js';
import { OwnerPasswordResetModule } from './auth/password-reset/password-reset.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { HealthModule } from './health/health.module.js';
import { RegistryModule } from './registry/registry.module.js';
import { ImportExportModule } from './import-export/import-export.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { GroupsModule } from './modules/groups/groups.module.js';
import { AttendanceModule } from './modules/attendance/attendance.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { RemindersModule } from './modules/reminders/reminders.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { LmsModule } from './modules/lms/lms.module.js';
import { MarksModule } from './modules/marks/marks.module.js';
import { ExamsModule } from './modules/marks/exams.module.js';
import { PosModule } from './modules/pos/pos.module.js';
import { OnboardingModule } from './modules/onboarding/onboarding.module.js';
import { CommerceModule } from './commerce/commerce.module.js';
import { SaasBillingModule } from './commerce/billing/billing.module.js';
import { CmsModule } from './cms/cms.module.js';
import { MediaModule } from './core/media/media.module.js';
import { SitePreviewModule } from './site-preview/site-preview.module.js';
import { PlatformConsoleModule } from './platform/console.module.js';
import { CenterSiteModule } from './cms/center/center-site.module.js';
import { PortalModule } from './portal/portal.module.js';
import { WhatsAppModule } from './whatsapp/whatsapp.module.js';
import { LearningModule } from './learning/learning.module.js';
import { MobileModule } from './mobile/mobile.module.js';
import { PcsModule } from './modules/pcs/pcs.module.js';
import { TenantWipeModule } from './platform/wipe/wipe.module.js';
import { CenterResetModule } from './commerce/center-reset/center-reset.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { AccountingModule } from './accounting/accounting.module.js';

/**
 * Root module. Routes are declared with FULL paths on each controller ('api/...', 'internal/...'):
 * there is no global prefix because Caddy's on-demand TLS calls GET /internal/tls-ask on 127.0.0.1.
 */
@Module({
  imports: [
    TenancyModule, AuthModule, OwnerPasswordResetModule, PlatformModule, HealthModule,
    RegistryModule, ImportExportModule, SettingsModule, UsersModule,
    GroupsModule, AttendanceModule, BillingModule, DashboardModule, RemindersModule, NotificationsModule, LmsModule,
    MarksModule, ExamsModule, PosModule, OnboardingModule,
    // sales & marketing (docs/SAAS-DESIGN.md): A1 commerce, A2 CMS / media / draft preview, A3 console API
    CommerceModule, CmsModule, MediaModule, SitePreviewModule, PlatformConsoleModule,
    // Phase 2 «فواتير الاشتراكات» (B1 fills it: Fawry payments booked by Odoo)
    SaasBillingModule,
    // Phase 3 «الموقع الإلكتروني»: center websites (A5 fills it: the builder API, publish, the catalog, inquiries)
    CenterSiteModule,
    // Phase 4 «بوابة الطلاب وأولياء الأمور» (p4-0's frame; A6 auth, A7 data fill their modules inside it)
    PortalModule,
    // Phase 5 «واتساب للأعمال» + «المحادثات» (wa-0's frame; M1 core, M2 sending, C1 chat fill their modules inside it)
    WhatsAppModule,
    // Phase 9 «التعلّم» (p9-0's frame; one module per work package inside it; everything OFF by default)
    LearningModule,
    // «ECMS Pro» app (Phase 8, p8-0): the frame of the four API work packages' modules
    MobileModule,
    PcsModule,
    // «إعادة تهيئة المركز وحذفه» (center-wipe.ts): the wipe engine, the console's danger zone, the owner's reset
    TenantWipeModule, CenterResetModule,
    // «الكتب والمذكرات» (docs/INVENTORY.md): the inventory, the reception's book sales, walk-in sales and returns
    InventoryModule,
    AccountingModule,
  ],
})
export class AppModule {}
