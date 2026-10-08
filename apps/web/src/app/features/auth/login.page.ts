import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { HttpErrorResponse } from '@angular/common/http';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { map } from 'rxjs';
import { TID } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { IS_DESKTOP_APP } from '../../core/context/desktop-shell';
import { AuthService } from '../../core/auth/auth.service';
import { isSafeReturnUrl, landingUrl } from '../../core/auth/home';
import { I18nService } from '../../core/i18n/i18n.service';
import { UserPrefs } from '../../core/prefs/user-prefs.service';
import { ThemeService } from '../../core/theme/theme.service';
import { Toast } from '../../core/feedback/toast.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { BrandMark } from '../../core/ui/brand-mark';
import { cleanDigits } from '../../core/forms/eg-validators';
import { BootError } from './boot-error';
import { DESKTOP_DOWNLOADS_ENABLED } from '../../core/layout/menu';

interface Perk {
  icon: string;
  key: string;
}

const CENTER_PERKS: readonly Perk[] = [
  { icon: 'graduation-cap', key: 'auth.hero.students' },
  { icon: 'clipboard-check', key: 'auth.hero.attendance' },
  { icon: 'banknote', key: 'auth.hero.payments' },
];
const PLATFORM_PERKS: readonly Perk[] = [
  { icon: 'house-plus', key: 'auth.hero.platformCreate' },
  { icon: 'globe', key: 'auth.hero.platformDomains' },
  { icon: 'activity', key: 'auth.hero.platformHealth' },
];

/**
 * OWNER: F1. Sign-in for centers (mobile/username) and the platform console (email). Split screen; full-page boot states;
 * «حمّل تطبيق الكمبيوتر» (/download) above the footer, except inside the desktop app.
 */
@Component({
  selector: 'ecms-login-page',
  imports: [
    NgTemplateOutlet, ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield,
    TuiButtonLoading, BrandMark, BootError,
  ],
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  /** the desktop app hides «حمّل تطبيق الكمبيوتر» (it is the app) */
  protected readonly inDesktopApp = inject(IS_DESKTOP_APP);
  /** download links: only when installers are published, and never inside the desktop app itself */
  protected readonly showDesktopLink = DESKTOP_DOWNLOADS_ENABLED && !this.inDesktopApp;
  private auth = inject(AuthService);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly form = inject(NonNullableFormBuilder).group({
    login: ['', [Validators.required]],
    password: ['', [Validators.required]],
  });
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly showPassword = signal(false);
  readonly siteName = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly perks = computed(() => (this.ctx.isPlatform() ? PLATFORM_PERKS : CENTER_PERKS));
  private langChanged = false;

  /** re-evaluates the field errors below on every form event (touched / value / status) */
  private readonly formTick = toSignal(this.form.events.pipe(map((_, i) => i)), { initialValue: -1 });
  readonly loginError = computed(() => {
    this.formTick();
    const c = this.form.controls.login;
    return c.touched && c.hasError('required') ? 'auth.loginRequired' : null;
  });
  readonly passwordError = computed(() => {
    this.formTick();
    const c = this.form.controls.password;
    return c.touched && c.hasError('required') ? 'auth.passwordRequired' : null;
  });

  constructor() {
    inject(PageTitle).set('');
  }

  toggleLang() {
    this.i18n.toggle();
    this.langChanged = true;
  }

  async submit() {
    if (this.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const { login, password } = this.form.getRawValue();
    try {
      const user = await this.auth.login({ login: cleanDigits(login), password });
      if (this.langChanged) await this.prefs.save({ lang: this.i18n.lang() }).catch(() => undefined);
      else this.prefs.applyUserSettings();
      const ret = this.route.snapshot.queryParamMap.get('returnUrl');
      await this.router.navigateByUrl(isSafeReturnUrl(ret) ? ret : landingUrl(this.ctx.isPlatform(), user.settings, user));
    } catch (e) {
      const status = (e as HttpErrorResponse).status;
      const fallback = status === 401 ? 'errors.invalid_credentials' : status === 0 ? 'errors.network' : status === 429 ? 'errors.too_many_requests' : 'errors.generic';
      this.error.set(this.toast.message(e, fallback));
      this.form.controls.password.reset();
    } finally {
      this.busy.set(false);
    }
  }
}
