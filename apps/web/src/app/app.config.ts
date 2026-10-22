import { type ApplicationConfig, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { routes } from './app.routes';
import { apiInterceptor } from './core/api/api.interceptor';
import { TranslocoHttpLoader } from '@ecms/client/i18n/transloco-loader';
import { AppContext } from './core/context/app-context';
import { AuthService } from './core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ThemeService } from './core/theme/theme.service';
import { provideEcmsTaiga } from './core/ui/taiga.providers';
import { UserPrefs } from './core/prefs/user-prefs.service';
import { NAV_BADGES } from '@ecms/client/notifications/nav-badges';
import { NotificationsStore } from './core/notifications/notifications.store';
import { PORTAL_PATH, SESSION_FREE_PATH, isSessionFreePath } from './core/http/public-link';
import { provideAppBaseHref } from './core/context/app-base';
import { StaffSessionPort } from '@ecms/client/auth/staff-session.port';

/** Public links (`/r/<token>`, `/s/<token>`), the signup wizard and the portal (`/portal`): no staff session restore there (core/http/public-link.ts). */
export { SESSION_FREE_PATH };

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // the staff session of the shared code (@ecms/client, Phase 8 P8-C); the portal's session port is bound on the
    // portal's lazy route (features/portal/portal.routes.ts), so nothing of the portal joins the initial code
    { provide: StaffSessionPort, useExisting: AuthService },
    // '/admin' when the app was entered under /admin, else '/': the same routes under both (core/context/app-base.ts)
    provideAppBaseHref(),
    // side-menu badges: the store's counts with the live unread total (the store runs only for a signed-in center user)
    { provide: NAV_BADGES, useFactory: () => inject(NotificationsStore).navBadges },
    ...provideEcmsTaiga(),
    provideRouter(routes, withComponentInputBinding(), withRouterConfig({ paramsInheritanceStrategy: 'always' })),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor])),
    provideTransloco({
      config: {
        availableLangs: ['ar', 'en'],
        defaultLang: 'ar',
        fallbackLang: 'ar',
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
        missingHandler: { useFallbackTranslation: true, logMissingKey: isDevMode() },
      },
      loader: TranslocoHttpLoader,
    }),
    // Boot: host context (platform vs center, the platform's surface) → silent session restore (never on the marketing
    // host after the console moved) → language.
    provideAppInitializer(async () => {
      const i18n = inject(I18nService);
      const ctx = inject(AppContext);
      const auth = inject(AuthService);
      const prefs = inject(UserPrefs);
      inject(ThemeService);
      if (PORTAL_PATH.test(location.pathname)) {
        // the portal's texts download with the boot, not after its first render (Transloco keeps them for the shell)
        const transloco = inject(TranslocoService);
        for (const path of [i18n.lang(), `portal/${i18n.lang()}`]) transloco.load(path).subscribe({ error: () => undefined });
      }
      await ctx.load();
      if (isSessionFreePath(location.pathname)) return;
      // Phase 7: the marketing host after the console moved — no session exists there (its API answers no auth route),
      // so /download and the rest start without one
      if (ctx.surface() === 'site') return;
      if (await auth.tryRestore()) {
        const lang = auth.user()?.settings?.lang;
        if (lang) i18n.setLang(lang);
        prefs.applyUserSettings();
      }
    }),
  ],
};
