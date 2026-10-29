import { ChangeDetectionStrategy, Component, ElementRef, Injector, ViewEncapsulation, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton, TuiStepper } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';
import { I18N_PIPES, ltrNumber } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { countForm, whatsappLink } from '../subscription/subscription.view';
import { storageText } from '../subscription/plan-format';
import { CenterStep } from './center.step';
import { DetailsStep } from './details.step';
import { OtpStep } from './otp.step';
import { ClosedStep, ExistsStep, ProvisionStep, ReceivedStep } from './outcome.steps';
import { SignupApi } from './signup-api';
import { type SignupStep, SIGNUP_FLOW_STEPS, signupStepIndex } from './signup.machine';
import { SignupStore } from './signup.store';
import { signupText } from './signup-texts';
import { sitePath } from './signup-context';

/**
 * Ask for the page font's subsets the first paint needs (a skeleton has no text, so the browser would fetch the Arabic
 * subset only once the headline renders, then swap and reflow it): at most FONT_WAIT_MS, never failing.
 */
const FONT_WAIT_MS = 1500;
function loadFonts(doc: Document): Promise<unknown> {
  const fonts = doc.fonts;
  if (!fonts?.load) return Promise.resolve();
  const sample = 'ابدأ تجربتك Start 0123';
  return Promise.race([
    Promise.all(['400', '600'].map((w) => fonts.load(`${w} 16px "Rubik Variable"`, sample))).catch(() => undefined),
    new Promise((r) => setTimeout(r, FONT_WAIT_MS)),
  ]);
}

/** `TID.signup.step(n)`: the step's place in the full (instant) wizard, so a test id never depends on the flow. */
const STEP_NUMBER: Record<SignupStep, number> = { details: 1, otp: 2, exists: 2, center: 3, provision: 4, received: 4, closed: 1 };

/**
 * /signup — «إنشاء حساب لمركزك», the self-serve signup wizard (docs/SAAS-DESIGN.md §5.4; platform host only, see
 * signupHostGuard). Built with Taiga but dressed like the public site it is entered from (docs/DESIGN.md §9: the paper
 * hero, Rubik display type, one red CTA, light only): the plan summary (`?plan=&period=` of the pricing CTA), then
 * «بياناتك» → «تأكيد الرقم» → «بيانات مركزك» → «تجهيز مركزك» (instant), «بياناتك» → «بيانات مركزك» → «تم استلام
 * الطلب» (assisted), or the off notice with «حجز عرض توضيحي». No session runs here (core/http/public-link.ts
 * SESSION_FREE_PATH); the signup token lives in SignupStore's memory only. Every link to the site or a center is a
 * plain href (a full page load: the site is ecms-site, a center is another host).
 */
@Component({
  selector: 'ecms-signup-page',
  imports: [
    TranslocoPipe, TuiButton, TuiSkeleton, TuiStepper, DetailsStep, OtpStep, CenterStep, ProvisionStep, ReceivedStep, ExistsStep,
    ClosedStep, ...I18N_PIPES,
  ],
  providers: [SignupApi, SignupStore, provideTranslocoScope('signup')],
  templateUrl: './signup.page.html',
  styleUrl: './signup.page.scss',
  // one stylesheet for the page and its step components, scoped under `ecms-signup-page` itself
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignupPage {
  protected readonly TID = TID;
  protected readonly store = inject(SignupStore);
  protected readonly i18n = inject(I18nService);
  private title = inject(Title);
  private meta = inject(Meta);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  readonly step = computed(() => this.store.state().step);
  readonly flowSteps = computed(() => SIGNUP_FLOW_STEPS[this.store.state().flow]);
  readonly stepIndex = computed(() => signupStepIndex(this.store.state()));
  readonly stepNumber = computed(() => STEP_NUMBER[this.step()]);
  /**
   * the page renders once, when the config call answered (or failed) and the `signup` texts are in: no layout shift
   * from texts or steps arriving after the first paint
   */
  readonly pageReady = computed(() => this.store.ready() && this.fontsReady() && !!this.i18n.t('signup.headline'));
  /** Rubik's Arabic and Latin subsets are in (or 1.5 s passed): the text does not reflow under the visitor */
  private readonly fontsReady = signal(false);
  /** the stepper is hidden on the off notice */
  readonly showStepper = computed(() => this.step() !== 'closed');

  /** the published CMS text (signup_texts) in this language, else null */
  private cms(key: 'headline' | 'subheadline'): string | null {
    return signupText(this.store.config()?.texts, key, (v) => v[this.i18n.lang()]);
  }
  /** signup off: the pitch turns to the demo (no trial is on offer) */
  readonly closed = computed(() => this.step() === 'closed');
  readonly headline = computed(() =>
    this.closed() ? this.i18n.t('signup.closed.headline') : (this.cms('headline') ?? this.i18n.t('signup.headline')),
  );
  /** the CMS one (the editor writes it for the mode the platform runs), else the i18n one of this flow */
  readonly subheadline = computed(() => {
    if (this.closed()) return this.i18n.t('signup.closed.lead');
    return this.cms('subheadline') ?? this.i18n.t(this.store.state().flow === 'assisted' ? 'signup.subheadlineAssisted' : 'signup.subheadline');
  });

  /** the summary card: plan name, period, trial days and the price of that period (VAT included) */
  readonly planName = computed(() => {
    const p = this.store.plan();
    return p ? this.i18n.l(p.name) : this.i18n.t('signup.summary.defaultPlan');
  });
  readonly price = computed(() => this.store.plan()?.prices.find((x) => x.period === this.store.period())?.amountGross ?? null);
  readonly trialDays = computed(() => {
    const n = this.store.plan()?.trialDays ?? 14;
    const lang = this.i18n.lang();
    return this.i18n.t(`signup.days.${countForm(n, lang)}`, { n: lang === 'ar' ? ltrNumber(String(n)) : String(n) });
  });
  /**
   * Phase 10 (W1): the public plans carry their entitlements — every trial is the Learning plan («بكل مزايا باقة
   * التعلّم»), whatever `?plan=` preselected (kept as the preference for the checkout), and the card says what the
   * chosen plan includes. An API without them keeps the summary of before.
   */
  readonly learningTrial = computed(() => (this.store.plans()?.plans ?? []).some((p) => p.entitlements?.learning));
  readonly includesKey = computed(() => {
    const e = this.store.plan()?.entitlements;
    return e ? (e.learning ? 'signup.summary.includesLearning' : 'signup.summary.includesBasic') : null;
  });
  readonly storageSize = computed(() => storageText(this.store.plan()?.includedStorageBytes ?? 0, this.i18n.lang()));
  readonly helpHref = computed(() => whatsappLink(this.store.config()?.salesWhatsApp, this.i18n.t('signup.helpMessage')));
  /** a public-site page in the wizard's language (`/en/…` in English) */
  protected site(path: string): string {
    return sitePath(path, this.i18n.lang());
  }

  constructor() {
    const route = inject(ActivatedRoute);
    const doc = inject(DOCUMENT);
    void this.store.init(route.snapshot.queryParamMap, doc.cookie ?? '');
    void loadFonts(doc).then(() => this.fontsReady.set(true));
    // the tab title of a public page: «إنشاء حساب — ECMS Pro» (not the console's «… · لوحة تحكم المنصة»)
    effect(() => this.title.setTitle(this.i18n.t('signup.docTitle') || 'ECMS Pro'));
    // SEO-A: its own description (docs/design/copy/seo.md row /signup); the page itself is never indexed (Caddy's
    // X-Robots-Tag on every SPA answer, robots.txt), but a shared link shows it
    effect(() => {
      const description = this.i18n.t('signup.docDescription');
      if (description && description !== 'signup.docDescription') this.meta.updateTag({ name: 'description', content: description });
    });
    // a new step takes the focus to its heading (keyboard and screen-reader users land on it); the first one does not
    let first = true;
    effect(() => {
      this.step();
      if (first) {
        first = false;
        return;
      }
      untracked(() =>
        afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('#signup-step-title')?.focus({ preventScroll: false }), { injector: this.injector }),
      );
    });
  }
}
