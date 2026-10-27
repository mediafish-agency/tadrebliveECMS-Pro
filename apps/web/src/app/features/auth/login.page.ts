import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { APP_BASE_HREF, NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom, map, merge } from 'rxjs';
import { API, TID, type AuthResponse, type HandoffRequest } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { IS_DESKTOP_APP } from '../../core/context/desktop-shell';
import { AuthService } from '../../core/auth/auth.service';
import { isSafeReturnUrl, landingUrl, staffEntryHref } from '../../core/auth/home';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../../core/prefs/user-prefs.service';
import { ThemeService } from '../../core/theme/theme.service';
import { Toast } from '../../core/feedback/toast.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { BrandMark } from '../../core/ui/brand-mark';
import { cleanDigits } from '../../core/forms/eg-validators';
import { BootError } from './boot-error';
import { loginPhone, takeHandoffFragment } from './login.page.handoff';
import { DESKTOP_DOWNLOADS_ENABLED } from '../../core/layout/menu';
import { LabelFor } from '../../engine/form/label-for';
import { LoginTotpStep } from './totp-step';
import { isTotpRequired } from './totp-input';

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

/** Where the signup → center handoff stands on this page (docs/SAAS-DESIGN.md §5.4 step 5). */
type HandoffState = 'none' | 'working' | 'failed';

/**
 * The handoff's line above the sign-in form: «جارٍ الدخول إلى مركزك…» while the token is exchanged, then (when it
 * expired, was used or the center cannot take it) the fallback «سجّل الدخول برقم المحمول وكلمة المرور التي اخترتها.».
 * Its texts are the `signup` scope's, loaded only when a handoff arrives.
 */
@Component({
  selector: 'ecms-handoff-notice',
  imports: [TranslocoPipe, TuiIcon, TuiLoader],
  providers: [provideTranslocoScope('signup')],
  template: `
    @if (state() === 'working') {
      <div class="notice" role="status" data-testid="login-handoff"><tui-loader size="s" /><span>{{ 'signup.handoff.working' | transloco }}</span></div>
    } @else if (state() === 'failed') {
      <div class="notice warn" role="alert" data-testid="login-handoff-failed">
        <tui-icon icon="@tui.info" />
        <span><b>{{ 'signup.handoff.failedTitle' | transloco }}</b><br />{{ 'signup.handoff.fallback' | transloco }}</span>
      </div>
    }
  `,
  styles: `:host { display: block; } .notice { margin-block-end: var(--ecms-space-1); } tui-loader { flex: none; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HandoffNotice {
  readonly state = input<HandoffState>('none');
}

/**
 * OWNER: F1 (the handoff and the phone prefill: W3). Sign-in for centers (mobile/username) and the platform console
 * (email). Split screen; full-page boot states; «حمّل تطبيق الكمبيوتر» (/download) above the footer, except inside the
 * desktop app.
 *
 * The signup → center handoff (docs/SAAS-DESIGN.md §5.4 step 5): the wizard's «الدخول إلى مركزك» opens
 * `/admin/login#handoff=<token>&phone=<mobile>` on the new center. The fragment is read and removed from the address
 * bar at once (`takeHandoffFragment`, login.page.handoff.ts, before any request), the token is exchanged for the normal session
 * (POST API.saas.handoff, `X-ECMS: 1` + the browser's Origin) and the owner lands on their home page. When that fails
 * (expired, already used), the form stays with the mobile number prefilled. `?phone=` prefills it too (any link that
 * knows the owner's number); only a valid Egyptian mobile is ever put in the field.
 *
 * «نسيت كلمة المرور؟» (a center host): a link to /forgot-password (forgot-password.page.ts — the owner's reset with a
 * code to their own mobile; a number already typed here goes along as `?phone=`) and the staff line «إن لم تكن مالك
 * المركز فاطلب كلمة مرور جديدة من إدارة المركز.». Back from a reset (`?reset=1&phone=`) the page says «تم تغيير كلمة
 * المرور…» with the number filled in. The platform console keeps its CLI line.
 */
@Component({
  selector: 'ecms-login-page',
  imports: [
    NgTemplateOutlet, ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiLink,
    TuiTextfield, TuiButtonLoading, BrandMark, BootError, HandoffNotice, LoginTotpStep,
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
  private http = inject(HttpClient);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private document = inject(DOCUMENT);
  private baseHref = inject(APP_BASE_HREF, { optional: true }) ?? '/';

  readonly form = inject(NonNullableFormBuilder).group({
    login: ['', [Validators.required]],
    password: ['', [Validators.required]],
  });
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly showPassword = signal(false);
  /**
   * Platform staff with two-step verification (A4): after 401 `totp_required` the page asks for the code; the email
   * and password stay in the form (never shown again) and are sent again with it.
   */
  readonly totpStep = signal(false);
  readonly totpError = signal<string | null>(null);
  private readonly totpForm = viewChild(LoginTotpStep);
  /** the signup → center handoff on this page load */
  readonly handoff = signal<HandoffState>('none');
  /** back from «نسيت كلمة المرور؟» (`?reset=1`): «تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.» */
  readonly resetDone = signal(false);
  /** back from «إعادة تهيئة بيانات المركز» (`?centerReset=1`, /reset-progress): «تمت إعادة تهيئة بيانات المركز. سجّل الدخول بكلمة المرور نفسها.» */
  readonly centerResetDone = signal(false);
  readonly siteName = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly perks = computed(() => (this.ctx.isPlatform() ? PLATFORM_PERKS : CENTER_PERKS));
  private langChanged = false;
  /** settles once the router no longer holds the handoff fragment (forgetFragment) */
  private fragmentForgotten: Promise<void> = Promise.resolve();

  /**
   * re-evaluates the field errors below on every form event (touched / value / status) — of the group and of each
   * field: once the group is touched, a field's own blur or `markAllAsTouched()` emits on the field only
   */
  private readonly formTick = toSignal(
    merge(this.form.events, this.form.controls.login.events, this.form.controls.password.events).pipe(map((_, i) => i)),
    { initialValue: -1 },
  );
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
  /** «نسيت كلمة المرور؟» carries a mobile number already typed in the sign-in field (never a username) */
  readonly forgotParams = computed(() => {
    this.formTick();
    const phone = loginPhone(cleanDigits(this.form.controls.login.value));
    return phone ? { phone } : {};
  });

  constructor() {
    inject(PageTitle).set('');
    // first thing: the handoff token leaves the address bar and the history entry before anything else runs
    const fragment = takeHandoffFragment();
    if (fragment) this.fragmentForgotten = this.forgetFragment();
    // the signup wizard's language: this center's sign-in page is a new origin (nothing remembered here yet)
    if (fragment?.lang) this.i18n.setLang(fragment.lang);
    if (this.ctx.isPlatform() || this.ctx.error()) return;
    this.resetDone.set(this.route.snapshot.queryParamMap.get('reset') === '1');
    this.centerResetDone.set(this.route.snapshot.queryParamMap.get('centerReset') === '1');
    const phone = fragment?.phone ?? loginPhone(this.route.snapshot.queryParamMap.get('phone'));
    if (phone) {
      this.form.controls.login.setValue(phone);
      // the number is known: the password is what is left to type
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')?.focus());
    }
    if (fragment?.handoff) void this.exchangeHandoff(fragment.token);
  }

  /** The handoff token → the normal session (AuthResponse), then the owner's landing page; on failure the form stays. */
  private async exchangeHandoff(token: string | null): Promise<void> {
    if (!token) {
      this.handoff.set('failed');
      return;
    }
    this.handoff.set('working');
    this.busy.set(true);
    try {
      await this.fragmentForgotten;
      const body: HandoffRequest = { token };
      const r = await firstValueFrom(this.http.post<AuthResponse>(API.saas.handoff, body, { headers: { 'X-ECMS': '1' } }));
      // the same session a sign-in gives (AuthService keeps its access token and user in these signals)
      this.auth.accessToken.set(r.accessToken);
      this.auth.user.set(r.user);
      this.prefs.applyUserSettings();
      await this.land(landingUrl(false, r.user.settings, r.user));
    } catch {
      this.handoff.set('failed');
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * The address bar lost the fragment at once (takeHandoffFragment); the router still holds the URL it started with,
   * and a later cancelled navigation writes that URL back (Router.restoreHistory). Once the first navigation has ended
   * (a task later), one replace-navigation to this same page without the fragment lets the router forget it too
   * (same route and params: no guard runs again, the page is kept).
   */
  private async forgetFragment(): Promise<void> {
    await new Promise((r) => setTimeout(r));
    if (!this.router.url.includes('#')) return;
    await this.router.navigate([], { relativeTo: this.route, queryParamsHandling: 'preserve', replaceUrl: true }).catch(() => false);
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
    this.handoff.set('none');
    this.resetDone.set(false);
    this.centerResetDone.set(false);
    try {
      await this.signIn();
    } catch (e) {
      if (isTotpRequired(e)) {
        // the password was right: the second step (nothing else is said, and the password is kept for it)
        this.totpError.set(null);
        this.totpStep.set(true);
        return;
      }
      const status = (e as HttpErrorResponse).status;
      const fallback = status === 401 ? 'errors.invalid_credentials' : status === 0 ? 'errors.network' : status === 429 ? 'errors.too_many_requests' : 'errors.generic';
      this.error.set(this.toast.message(e, fallback));
      this.form.controls.password.reset();
    } finally {
      this.busy.set(false);
    }
  }

  /** The second step: the code (or a recovery code) with the same email and password. */
  async submitTotp(code: string) {
    if (this.busy()) return;
    this.busy.set(true);
    this.totpError.set(null);
    try {
      await this.signIn(code);
    } catch (e) {
      const status = (e as HttpErrorResponse).status;
      this.totpError.set(this.toast.message(e, status === 0 ? 'errors.network' : status === 429 ? 'errors.too_many_requests' : 'errors.generic'));
      this.totpForm()?.reset();
    } finally {
      this.busy.set(false);
    }
  }

  /** Back to the email and password (the password is typed again). */
  leaveTotp() {
    this.totpStep.set(false);
    this.totpError.set(null);
    this.form.controls.password.reset();
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')?.focus(), { injector: this.injector });
  }

  private async signIn(totp?: string): Promise<void> {
    const { login, password } = this.form.getRawValue();
    const user = await this.auth.login({ login: cleanDigits(login), password, ...(totp ? { totp } : {}) });
    if (this.langChanged) await this.prefs.save({ lang: this.i18n.lang() }).catch(() => undefined);
    else this.prefs.applyUserSettings();
    const ret = this.route.snapshot.queryParamMap.get('returnUrl');
    await this.land(isSafeReturnUrl(ret) ? ret : landingUrl(this.ctx.isPlatform(), user.settings, user));
  }

  /**
   * Go to the signed-in page: in-app as always, except on a center whose website is on while the app runs at the root
   * base — then one full page load to `/admin<path>` (Phase 3 staff entry, landing.ts staffEntryHref).
   */
  private async land(target: string): Promise<void> {
    const href = staffEntryHref(target, { isPlatform: this.ctx.isPlatform(), siteEnabled: this.ctx.siteEnabled(), baseHref: this.baseHref });
    if (href) {
      this.document.location.assign(href);
      return;
    }
    await this.router.navigateByUrl(target);
  }
}

