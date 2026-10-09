import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import type { Lang, SignupTextsGlobal } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { SIGNUP_TEXT_GROUPS, linkSegments, withTemplateTokens } from './content-meta';
import { missingMarks } from './global-editor.state';
import { GlobalFrame, injectCmsAccess, injectGlobalEditor } from './global-frame';



/** The wizard's fixed words the preview shows in either language (they ship with the wizard: W3's `signup` scope). */
const PREVIEW_WORDS = {
  name: { ar: 'اسمك', en: 'Your name' },
  phone: { ar: 'رقم المحمول', en: 'Mobile number' },
  submit: { ar: 'التالي', en: 'Next' },
  terms: { ar: 'الشروط والأحكام', en: 'Terms and Conditions' },
  privacy: { ar: 'سياسة الخصوصية', en: 'Privacy Policy' },
} as const;

/**
 * /admin/content/signup-texts «نصوص صفحة التسجيل»: the editable texts of the /signup wizard (`signup_texts`): its
 * headline, the consent labels (the legal pages' versions are recorded with each consent) and the confirmation
 * messages. The step chrome (buttons, field labels, errors) ships with the app and is not edited here.
 */
@Component({
  selector: 'ecms-cms-signup-texts-page',
  imports: [TranslocoPipe, TuiIcon, TuiSegmented, BilingualText, GlobalFrame],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page">
      <ecms-global-frame [state]="$any(texts)" [readonly]="ro()" [title]="'cms.signupTexts.title' | transloco" [subtitle]="'cms.signupTexts.subtitle' | transloco">
        @if (texts.value(); as v) {
          <div class="layout">
            <div class="forms">
              @for (g of groups; track g.key) {
                <section class="card stack">
                  <h2 class="sub">{{ ('cms.signupTexts.group.' + g.key) | transloco }}</h2>
                  @for (f of g.fields; track f.key) {
                    <ecms-bilingual-text [kind]="f.kind" [label]="('cms.signupTexts.f.' + f.key) | transloco" [value]="v[f.key]" [max]="f.max" [readonly]="ro()"
                                         [required]="required(f.key)" [path]="f.key" [missing]="marks(texts.missing(), f.key)"
                                         [hint]="f.hint ? hint(f.hint) : null" (valueChange)="set(v, f.key, $event)" />
                  }
                </section>
              }
              <p class="note"><tui-icon icon="@tui.info" />{{ 'cms.signupTexts.chromeNote' | transloco }}</p>
            </div>

            <aside class="card preview" [attr.aria-label]="'cms.signupTexts.preview' | transloco">
              <div class="pv-head">
                <h2 class="sub">{{ 'cms.signupTexts.preview' | transloco }}</h2>
                <tui-segmented size="s" [activeItemIndex]="pvLang() === 'ar' ? 0 : 1" (activeItemIndexChange)="pvLang.set($event === 0 ? 'ar' : 'en')">
                  <button type="button">العربية</button><button type="button">English</button>
                </tui-segmented>
              </div>
              @let pl = pvLang();
              <div class="mock" [attr.dir]="pl === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="pl" aria-hidden="true">
                <p class="m-title">{{ v.headline[pl] || '—' }}</p>
                @if (v.subheadline[pl]) { <p class="m-sub">{{ v.subheadline[pl] }}</p> }
                <span class="m-label">{{ pv('name') }}</span><span class="m-field"></span>
                <span class="m-label">{{ pv('phone') }}</span><span class="m-field ltr" dir="ltr">010 1234 5678</span>
                @for (k of consentKeys; track k) {
                  <p class="m-check"><span class="box"></span>
                    <span>@for (seg of segments(v[k][pl]); track $index) {@if (seg.link) {<span class="m-link">{{ pv(seg.link === 'privacy' ? 'privacy' : 'terms') }}</span>} @else {{{ seg.text }}}} @empty {—}</span>
                  </p>
                }
                <span class="m-btn">{{ pv('submit') }}</span>
              </div>
              <div class="mock done" [attr.dir]="pl === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="pl" aria-hidden="true">
                <tui-icon icon="@tui.circle-check" class="m-ok" />
                <p class="m-title">{{ v.successTitle[pl] || '—' }}</p>
                <p class="m-sub">{{ v.successText[pl] || '—' }}</p>
              </div>
              <div class="mock done" [attr.dir]="pl === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="pl" aria-hidden="true">
                <span class="m-tag">{{ 'cms.signupTexts.pv.assisted' | transloco }}</span>
                <tui-icon icon="@tui.phone-call" class="m-ok" />
                <p class="m-sub">{{ withPhone(v.assistedSuccessText[pl]) || '—' }}</p>
              </div>
            </aside>
          </div>
        }
      </ecms-global-frame>
    </section>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--ecms-space-5); align-items: start; }
    @media (max-width: 1199.98px) { .layout { grid-template-columns: minmax(0, 1fr); } }
    .forms { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .stack { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .sub { margin: 0; font: var(--ecms-font-heading); }
    .note { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .note tui-icon { font-size: 16px; flex: none; }
    .preview { position: sticky; inset-block-start: var(--ecms-space-4); display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .pv-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .mock { display: flex; flex-direction: column; gap: 8px; padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m); background: var(--ecms-canvas);
      box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .m-title { margin: 0; font: 600 18px/1.4 var(--tui-font-text, inherit); color: var(--ecms-text); }
    .m-sub { margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .m-label { font: var(--ecms-font-caption); color: var(--ecms-text-2); margin-block-end: -4px; }
    .m-field { display: flex; align-items: center; block-size: 32px; padding-inline: 10px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .m-field.ltr { justify-content: flex-end; }
    .m-link { color: var(--ecms-info); text-decoration: underline; text-underline-offset: 2px; }
    .m-tag { align-self: center; padding: 2px 8px; border-radius: 999px; background: var(--ecms-surface-2); font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .m-check { display: flex; align-items: flex-start; gap: 6px; margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text); }
    .box { inline-size: 14px; block-size: 14px; border-radius: 3px; box-shadow: inset 0 0 0 1.5px var(--ecms-border-strong); flex: none; margin-block-start: 2px; }
    .m-btn { display: grid; place-items: center; block-size: 36px; border-radius: var(--ecms-radius-s); background: var(--ecms-signal); color: #fff; font: 600 14px/1 var(--tui-font-text, inherit); }
    .done { align-items: center; text-align: center; }
    .m-ok { font-size: 28px; color: var(--ecms-ok); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsSignupTextsPage {
  private readonly i18n = inject(I18nService);
  private readonly access = injectCmsAccess();
  protected readonly ro = computed(() => !this.access.edit());
  protected readonly texts = injectGlobalEditor('signup_texts');
  protected readonly groups = SIGNUP_TEXT_GROUPS;
  protected readonly consentKeys: readonly (keyof SignupTextsGlobal)[] = ['termsLabel', 'privacyLabel', 'marketingLabel'];
  protected readonly marks = missingMarks;
  protected readonly pvLang = signal<Lang>(this.i18n.lang());

  /** a hint with its `[terms]` / `[phone]` markers turned into the placeholders the owner types */
  protected hint(key: string): string {
    return withTemplateTokens(this.i18n.t(key));
  }

  /** the preview's own words (the wizard's chrome) in the preview's language */
  protected pv(key: 'name' | 'phone' | 'submit' | 'terms' | 'privacy'): string {
    return PREVIEW_WORDS[key][this.pvLang()];
  }

  protected segments(text: string) {
    return text.trim() ? linkSegments(text) : [];
  }

  protected withPhone(text: string): string {
    return text.replace(/\{\{\s*phone\s*\}\}/g, '010 1234 5678');
  }

  protected required(key: keyof SignupTextsGlobal): boolean {
    return key !== 'subheadline' && key !== 'marketingLabel';
  }

  protected set(v: SignupTextsGlobal, key: keyof SignupTextsGlobal, text: SignupTextsGlobal[keyof SignupTextsGlobal]): void {
    this.texts.set({ ...v, [key]: text });
  }
}
