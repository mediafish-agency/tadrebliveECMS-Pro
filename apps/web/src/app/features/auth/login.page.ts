import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import type { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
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

/** OWNER: F1. Sign-in for centers (mobile/username) and the platform console (email). */
@Component({
  selector: 'ecms-login-page',
  imports: [
    ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule,
    TranslocoPipe, BrandMark, BootError,
  ],
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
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
  private langChanged = false;

  constructor() {
    inject(ThemeService);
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
      await this.router.navigateByUrl(isSafeReturnUrl(ret) ? ret : landingUrl(this.ctx.isPlatform(), user.settings));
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
