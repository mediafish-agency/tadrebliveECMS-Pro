import { type ApplicationConfig, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { provideDateFnsAdapter } from '@angular/material-date-fns-adapter';
import { MAT_DATE_LOCALE } from '@angular/material/core';
import { provideTransloco } from '@jsverse/transloco';
import { arEG } from 'date-fns/locale';
import { routes } from './app.routes';
import { apiInterceptor } from './core/api/api.interceptor';
import { TranslocoHttpLoader } from './core/i18n/transloco-loader';
import { AppContext } from './core/context/app-context';
import { AuthService } from './core/auth/auth.service';
import { I18nService } from './core/i18n/i18n.service';
import { ThemeService } from './core/theme/theme.service';
import { provideEcmsTaiga } from './core/ui/taiga.providers';
import { UserPrefs } from './core/prefs/user-prefs.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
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
    provideDateFnsAdapter({
      parse: { dateInput: ['dd/MM/yyyy', 'd/M/yyyy', 'yyyy-MM-dd'] },
      display: { dateInput: 'dd/MM/yyyy', monthYearLabel: 'LLL yyyy', dateA11yLabel: 'PPP', monthYearA11yLabel: 'LLLL yyyy' },
    }),
    { provide: MAT_DATE_LOCALE, useValue: arEG },
    // Boot: host context (platform vs center) → silent session restore → language.
    provideAppInitializer(async () => {
      const i18n = inject(I18nService);
      const ctx = inject(AppContext);
      const auth = inject(AuthService);
      const prefs = inject(UserPrefs);
      inject(ThemeService);
      await ctx.load();
      if (await auth.tryRestore()) {
        const lang = auth.user()?.settings?.lang;
        if (lang) i18n.setLang(lang);
        prefs.applyUserSettings();
      }
    }),
  ],
};
