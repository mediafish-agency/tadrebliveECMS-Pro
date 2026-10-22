import { ChangeDetectionStrategy, Component, Directive, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLink } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type FoundCenter, type ProvisionStatus, type SignupTextsGlobal } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { I18N_PIPES, PhonePipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ProvisionChecklist } from '../../shared/ui/provision-checklist';
import { whatsappLink } from '../subscription/subscription.view';
import { isCenterUrl, sitePath, withLoginPhone } from './signup-context';
import { SignupStore } from './signup.store';
import { nowrap, signupText } from './signup-texts';

/** Shared bits of the last steps: the CMS texts, the sales WhatsApp link, the platform host. */
@Directive()
abstract class OutcomeBase {
  protected readonly TID = TID;
  protected readonly store = inject(SignupStore);
  protected readonly i18n = inject(I18nService);
  protected readonly ctx = inject(AppContext);

  /** A published `signup_texts` value in this language with its placeholders filled, or null (the i18n text applies). */
  protected text(key: keyof SignupTextsGlobal, params?: Record<string, unknown>): string | null {
    return signupText(this.store.config()?.texts, key, (v) => v[this.i18n.lang()], params);
  }
  /** the owner's mobile as the app writes it, on one line («010 1234 5678» inside a sentence) */
  protected readonly phoneText = computed(() => nowrap(this.phonePipe.transform(this.store.details()?.phone)));
  private phonePipe = new PhonePipe();
  /** a public-site page in the wizard's language (`/en/…` in English) */
  protected site(path: string): string {
    return sitePath(path, this.i18n.lang());
  }
  /** «تحتاج إلى مساعدة؟» / «تواصل معنا»: WhatsApp to sales when the platform has a number */
  protected readonly salesHref = computed(() => whatsappLink(this.store.config()?.salesWhatsApp, this.i18n.t('signup.helpMessage')));
}

/**
 * Step 4 «تجهيز مركزك» (instant): the provisioning checklist (shared/ui, polled through GET API.saas.signup.status),
 * then «مركزك جاهز» with «الدخول إلى مركزك» — a FULL page load to `https://<slug>.<base>/admin/login#handoff=…`
 * (the login page signs the owner in and removes the fragment; a lapsed link is re-minted first) — or the failure card.
 */
@Component({
  selector: 'ecms-signup-provision',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, ProvisionChecklist, ...I18N_PIPES],
  template: `
    @if (done()) {
      <div class="outcome ok" role="status">
        <span class="outcome-ico" aria-hidden="true"><tui-icon icon="@tui.circle-check" /></span>
        <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ text('successTitle') ?? ('signup.provision.successTitle' | transloco) }}</h2>
        <p class="outcome-body">{{ text('successText') ?? ('signup.provision.successBody' | transloco) }}</p>
        @if (centerHost(); as host) {
          <p class="outcome-url">{{ 'signup.provision.url' | transloco }} <bdi dir="ltr" class="host">{{ host }}</bdi></p>
        }
        @if (enterUrl()) {
          <!-- a button, not a link: the single-use token is never a link to copy, drag or bookmark -->
          <button tuiButton type="button" appearance="accent" size="l" class="primary" [loading]="entering()" (click)="enter()"
                  [attr.data-testid]="TID.signup.enter">{{ 'signup.provision.enter' | transloco }}</button>
        }
        @if (!handoff()) { <p class="field-hint">{{ 'signup.provision.fallback' | transloco }}</p> }
      </div>
    } @else if (failed()) {
      <div class="outcome bad" role="alert">
        <span class="outcome-ico" aria-hidden="true"><tui-icon icon="@tui.triangle-alert" /></span>
        <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ (slow() ? 'signup.provision.slowTitle' : 'signup.provision.failureTitle') | transloco }}</h2>
        <p class="outcome-body">{{ (slow() ? 'signup.provision.slowBody' : 'signup.provision.failureBody') | transloco: { phone: phoneText() } }}</p>
        @if (salesHref(); as href) {
          <a tuiButton appearance="secondary" size="l" iconStart="@tui.message-circle" [href]="href" target="_blank" rel="noopener noreferrer">
            {{ 'signup.provision.failureCta' | transloco }}
          </a>
        }
      </div>
    } @else {
      <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.provision.title' | transloco }}</h2>
      <p class="lead">{{ 'signup.provision.lead' | transloco }}</p>
      <div [attr.data-testid]="TID.signup.progress" aria-live="polite">
        <ecms-provision-checklist [status]="provision()" />
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProvisionStep extends OutcomeBase {
  private readonly result = this.store.result;
  /** the checklist's input, without the server's error text (a public page never shows internal errors) */
  readonly provision = computed<ProvisionStatus | null>(() => {
    const p = this.result()?.provision;
    return p ? { ...p, error: null } : null;
  });
  readonly done = computed(() => this.result()?.status === 'done');
  readonly slow = computed(() => !this.done() && this.store.pollTimedOut());
  readonly failed = computed(() => {
    const s = this.result()?.status;
    return s === 'failed' || s === 'rejected' || s === 'expired' || this.result()?.provision?.status === 'failed' || this.slow();
  });
  /** the handoff link, only when it is a center of this platform */
  readonly handoff = computed(() => {
    const url = this.result()?.handoffUrl;
    return isCenterUrl(url, this.ctx.platformHost(), location.protocol) ? url : null;
  });
  /** the handoff, else (no handoff could be issued) the center's sign-in page; the owner's mobile prefilled either way */
  readonly enterUrl = computed(() => {
    const phone = this.store.details()?.phone;
    const h = this.handoff();
    const lang = this.i18n.lang();
    if (h) return withLoginPhone(h, phone, lang);
    const center = this.result()?.centerUrl;
    return isCenterUrl(center, this.ctx.platformHost(), location.protocol) ? withLoginPhone(`${new URL(center).origin}/admin/login`, phone, lang) : null;
  });
  readonly entering = signal(false);

  /** A full page load into the center (another host): a fresh handoff first when the 120 s one is about to lapse. */
  async enter(): Promise<void> {
    if (this.entering()) return;
    this.entering.set(true);
    await this.store.refreshHandoff();
    const url = this.enterUrl();
    if (url) location.assign(url);
    else this.entering.set(false);
  }

  readonly centerHost = computed(() => {
    const url = this.handoff() ?? this.result()?.centerUrl ?? null;
    try {
      return url ? new URL(url).host : null;
    } catch {
      return null;
    }
  });
}

/** Assisted mode: «تم استلام طلبك» (an admin calls the owner, approves, and sends the sign-in details on WhatsApp). */
@Component({
  selector: 'ecms-signup-received',
  imports: [TranslocoPipe, TuiButton, TuiIcon, ...I18N_PIPES],
  template: `
    <div class="outcome ok" role="status" [attr.data-testid]="TID.signup.assistedDone">
      <span class="outcome-ico" aria-hidden="true"><tui-icon icon="@tui.mail-check" /></span>
      <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.received.title' | transloco }}</h2>
      <p class="outcome-body">{{ text('assistedSuccessText', { phone: phoneText() }) ?? ('signup.received.body' | transloco: { phone: phoneText() }) }}</p>
      <a tuiButton appearance="secondary" size="l" [href]="site('/features')">{{ 'signup.received.cta' | transloco }}</a>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivedStep extends OutcomeBase {}

/** «لديك مركز مسجّل بالفعل»: the verified phone already owns a center (one trial per phone). */
@Component({
  selector: 'ecms-signup-exists',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLink],
  template: `
    <div class="outcome" role="status">
      <span class="outcome-ico" aria-hidden="true"><tui-icon icon="@tui.building-2" /></span>
      <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.otp.existsTitle' | transloco }}</h2>
      @if (centers().length === 1) {
        <p class="outcome-body">{{ 'signup.otp.existsBody' | transloco: { center: nameOf(centers()[0]!) } }}</p>
      } @else {
        <p class="outcome-body">{{ 'signup.otp.existsBodyMany' | transloco }}</p>
      }
      <ul class="centers">
        @for (c of centers(); track c.slug; let i = $index) {
          <li>
            <span class="center-name">{{ nameOf(c) }}</span>
            <bdi dir="ltr" class="host">{{ hostOf(c) }}</bdi>
            @if (safe(c.url)) {
              <a tuiButton [appearance]="i === 0 ? 'accent' : 'secondary'" size="m" [href]="signInUrl(c)" [attr.data-testid]="TID.signup.existingCenter(i)">
                {{ 'signup.otp.existsOpen' | transloco }}
              </a>
            }
          </li>
        }
      </ul>
      <p class="more">
        {{ 'signup.otp.existsMore' | transloco }}
        <a tuiLink [href]="salesHref() ?? site('/contact')" [attr.target]="salesHref() ? '_blank' : null" rel="noopener noreferrer">{{ 'signup.otp.existsContact' | transloco }}</a>
      </p>
      <button tuiButton type="button" appearance="flat" size="m" (click)="store.restart()">{{ 'signup.otp.existsOther' | transloco }}</button>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExistsStep extends OutcomeBase {
  readonly centers = this.store.existing;
  nameOf(c: FoundCenter): string {
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  }
  hostOf(c: FoundCenter): string {
    try {
      return new URL(c.url).host;
    } catch {
      return c.slug;
    }
  }
  safe(url: string): boolean {
    return isCenterUrl(url, this.ctx.platformHost(), location.protocol);
  }
  /** the center's sign-in page with the (now proven) mobile prefilled */
  signInUrl(c: FoundCenter): string {
    return withLoginPhone(c.url, this.store.details()?.phone, this.i18n.lang());
  }
}

/** Signup is off: book a demo instead (the site's CTAs already point there). */
@Component({
  selector: 'ecms-signup-closed',
  imports: [TranslocoPipe, TuiButton, TuiIcon],
  template: `
    <div class="outcome" role="status" data-testid="signup-closed">
      <span class="outcome-ico" aria-hidden="true"><tui-icon icon="@tui.calendar-check" /></span>
      <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.closed.title' | transloco }}</h2>
      <p class="outcome-body">{{ 'signup.closed.body' | transloco }}</p>
      <a tuiButton appearance="accent" size="l" class="primary" [href]="site('/demo')" data-testid="signup-demo">{{ 'signup.closed.cta' | transloco }}</a>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClosedStep extends OutcomeBase {}
