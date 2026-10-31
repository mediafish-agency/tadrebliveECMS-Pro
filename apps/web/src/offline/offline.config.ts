import { APP_BASE_HREF } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, type ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { RouterOutlet, provideRouter, withHashLocation } from '@angular/router';
import { TuiRoot } from '@taiga-ui/core';
import { provideTransloco } from '@jsverse/transloco';
import { StaffSessionPort } from '@ecms/client/auth/staff-session.port';
import { AuthService } from '../app/core/auth/auth.service';
import { AppContext } from '../app/core/context/app-context';
import { ThemeService } from '../app/core/theme/theme.service';
import { provideEcmsTaiga } from '../app/core/ui/taiga.providers';
import { PosPage } from '../app/features/pos/pos.page';
import { FAKE_BOOT, FAKE_USER, FakeLocalApi } from './fake-local-api';
import { LocalApi, localApiInterceptor } from './local-api';
import { OfflineI18nLoader } from './offline-i18n.loader';

/** Root of the bundled offline reception page: only the reception screen, inside <tui-root> for its dialogs and hints. */
@Component({
  selector: 'ecms-offline-root',
  imports: [RouterOutlet, TuiRoot],
  template: '<tui-root><router-outlet /></tui-root>',
  styles: ':host { display: block; min-block-size: 100dvh; } tui-root { min-block-size: 100dvh; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfflineApp {}

/**
 * The app's providers without /api/boot, a session restore or a network: docs/DESKTOP-OFFLINE-PLAN.md §2. The hash route keeps the
 * page's own file in the address (a page in the shell has no server to answer another path). The boot and the user are set
 * directly: O3's PIN sign-in replaces FAKE_USER, and O2's store replaces FAKE_BOOT and FakeLocalApi.
 */
export const offlineConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: StaffSessionPort, useExisting: AuthService },
    { provide: APP_BASE_HREF, useValue: '/' },
    { provide: LocalApi, useClass: FakeLocalApi },
    ...provideEcmsTaiga(),
    provideRouter([{ path: '', component: PosPage }, { path: '**', redirectTo: '' }], withHashLocation()),
    provideHttpClient(withInterceptors([localApiInterceptor])),
    provideTransloco({
      config: {
        availableLangs: ['ar', 'en'],
        defaultLang: 'ar',
        fallbackLang: 'ar',
        reRenderOnLangChange: true,
        prodMode: true,
        missingHandler: { useFallbackTranslation: true, logMissingKey: false },
      },
      loader: OfflineI18nLoader,
    }),
    provideAppInitializer(() => {
      inject(ThemeService);
      inject(AppContext).boot.set(FAKE_BOOT);
      inject(AuthService).user.set(FAKE_USER);
    }),
  ],
};
