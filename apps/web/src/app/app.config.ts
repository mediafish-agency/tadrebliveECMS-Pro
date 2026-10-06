import { type ApplicationConfig, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { routes } from './app.routes';
import { apiInterceptor } from './core/api/api.interceptor';
import { TranslocoHttpLoader } from './core/i18n/transloco-loader';
import { AppContext } from './core/context/app-context';
import { AuthService } from './core/auth/auth.service';
import { I18nService } from './core/i18n/i18n.service';
import { ThemeService } from './core/theme/theme.service';
import { provideEcmsTaiga } from './core/ui/taiga.providers';
import { UserPrefs } from './core/prefs/user-prefs.service';
import { NAV_BADGES } from './core/notifications/nav-badges';
import { NotificationsStore } from './core/notifications/notifications.store';

/**
 * Pages anyone holding a link may open, signed in or not (the public receipt /r/<token>): the app never restores a
 * session there, so nothing authenticated runs (no refresh, no notification stream, no LMS status) and a staff member
 * scanning a student's QR does not bring their own session into it.
 */
export const SESSION_FREE_PATH = /^\/r\//;

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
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
    // Boot: host context (platform vs center) → silent session restore → language.
    provideAppInitializer(async () => {
      const i18n = inject(I18nService);
      const ctx = inject(AppContext);
      const auth = inject(AuthService);
      const prefs = inject(UserPrefs);
      inject(ThemeService);
      await ctx.load();
      if (SESSION_FREE_PATH.test(location.pathname)) return;
      if (await auth.tryRestore()) {
        const lang = auth.user()?.settings?.lang;
        if (lang) i18n.setLang(lang);
        prefs.applyUserSettings();
      }
    }),
  ],
};
