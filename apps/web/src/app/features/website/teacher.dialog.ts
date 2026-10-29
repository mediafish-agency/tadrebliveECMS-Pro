import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CENTER_SITE_LIMITS, TID, emptyItemSeo, type L, type TeacherProfileDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { apiCode } from '../../shared/site-editor/draft-saver';
import { MediaField } from '../../shared/site-editor/media-field';
import { MediaStore } from '../../shared/site-editor/media-store';
import { centerSlugify } from './new-page.dialog';
import { ItemSeo } from './item-seo';
import { emptyL, teacherProblems, teacherWrite } from './profile-model';
import { WebsiteApi } from './website-api';

export interface TeacherDialogData {
  profile: TeacherProfileDto;
  /** the teacher's name in the center's records (a suggestion for the public name) */
  name: string;
}

/**
 * A teacher's public profile on the website (docs/SAAS-DESIGN.md §6): the public name, title line, bio, photo — shown
 * only with «وافق المدرس على نشر صورته» (the server stamps who confirmed it) —, qualifications, years of experience
 * and the address /teachers/<address>. Never a phone, WhatsApp, share or note: those are not in the profile at all.
 */
@Component({
  selector: 'ecms-website-teacher-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiSwitch, TuiTextfield, AppDatePipe, BilingualText, MediaField, ItemSeo],
  providers: [MediaStore],
  template: `
    <div class="dialog-form">
      <label class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="p().visible" (ngModelChange)="patch({ visible: !!$event })" [attr.data-testid]="TID.website.settingsField('teacher-visible')" />
        <span class="sw-text">{{ 'website.teachers.visible' | transloco }}<small>{{ 'website.teachers.visibleHint' | transloco }}</small></span>
      </label>
      <ecms-bilingual-text [label]="'website.teachers.displayName' | transloco" [value]="p().displayName" [max]="120" [required]="true" path="teacher.displayName"
                           [missing]="{ ar: !p().displayName.ar.trim(), en: false }" (valueChange)="setName($event)" />
      <ecms-bilingual-text [label]="'website.teachers.headline' | transloco" [value]="p().headline" [max]="160" path="teacher.headline"
                           [hint]="'website.teachers.headlineHint' | transloco" (valueChange)="patch({ headline: $event })" />
      <ecms-bilingual-text kind="markdown" [label]="'website.teachers.bio' | transloco" [value]="p().bio" [max]="3000" path="teacher.bio" (valueChange)="patch({ bio: $event })" />
      <div class="field">
        <tui-textfield iconStart="@tui.link" [invalid]="!!slugError()">
          <label tuiLabel>{{ 'website.slug' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [maxLength]="slugMax" [ngModel]="p().slug" (ngModelChange)="setSlug($event)"
                 [attr.data-testid]="TID.website.settingsField('teacher-slug')" />
        </tui-textfield>
        @if (slugError()) { <tui-error [error]="slugError()" /> }
        @else { <small class="field-hint">{{ 'website.pages.addressWillBe' | transloco }} <bdi dir="ltr">/teachers/{{ p().slug || '…' }}</bdi></small> }
      </div>

      <ecms-media-field [label]="'website.teachers.photo' | transloco" [value]="photoRef()" path="teacher.photo" (valueChange)="setPhoto($event?.mediaId ?? null)" />
      @if (p().photoMediaId) {
        <label class="switch">
          <input tuiSwitch type="checkbox" [ngModel]="p().photoConsent" (ngModelChange)="patch({ photoConsent: !!$event })" [attr.data-testid]="TID.website.consent('teacher-photo')" />
          <span class="sw-text">{{ 'website.teachers.photoConsent' | transloco }}<small>{{ 'website.teachers.photoConsentHint' | transloco }}</small></span>
        </label>
        @if (p().photoConsent && p().photoConsentAt) {
          <small class="stamp"><tui-icon icon="@tui.shield-check" />{{ 'website.teachers.photoConsentStamp' | transloco: { at: (p().photoConsentAt | appDate: 'datetime') } }}</small>
        } @else if (!p().photoConsent) {
          <small class="stamp need"><tui-icon icon="@tui.eye-off" />{{ 'website.teachers.photoHidden' | transloco }}</small>
        }
      }

      <div class="quals">
        <span class="field-label">{{ 'website.teachers.qualifications' | transloco }}</span>
        @for (q of p().qualifications; track $index; let i = $index) {
          <div class="qual">
            <ecms-bilingual-text class="grow" [label]="'website.teachers.qualificationN' | transloco: { n: i + 1 }" [value]="q" [max]="160" [path]="'teacher.q.' + i"
                                 (valueChange)="setQual(i, $event)" />
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" (click)="removeQual(i)">{{ 'common.delete' | transloco }}</button>
          </div>
        }
        @if (p().qualifications.length < 8) {
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" class="add" (click)="addQual()">{{ 'website.teachers.addQualification' | transloco }}</button>
        }
      </div>

      <div class="row">
        <tui-textfield>
          <label tuiLabel>{{ 'website.teachers.years' | transloco }}</label>
          <input tuiInput dir="ltr" inputmode="numeric" autocomplete="off" [ngModel]="p().yearsExperience ?? ''" (ngModelChange)="setYears($event)" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>{{ 'website.sort' | transloco }}</label>
          <input tuiInput dir="ltr" inputmode="numeric" autocomplete="off" [ngModel]="p().sort" (ngModelChange)="patch({ sort: toInt($event) })" />
        </tui-textfield>
      </div>
      <!-- SEO-B: the teacher page in search results -->
      <ecms-item-seo [value]="seo()" testId="teacher-seo" (valueChange)="patch({ seo: $event })" />

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [loading]="busy()" [disabled]="problems().length > 0"
                [attr.data-testid]="TID.website.settingsField('teacher-save')" (click)="save()">{{ 'common.save' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .field { display: flex; flex-direction: column; gap: 4px; }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .stamp { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: var(--ecms-radius-s); font: var(--ecms-font-caption); color: var(--ecms-ok); background: var(--ecms-ok-bg); }
    .stamp.need { color: var(--ecms-text-2); background: var(--ecms-surface-2); }
    .quals { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .qual { display: flex; align-items: flex-start; gap: 4px; }
    .grow { flex: 1; min-inline-size: 0; }
    .add { align-self: flex-start; }
    .row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeacherDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<TeacherDialogData, TeacherProfileDto>();
  private readonly api = inject(WebsiteApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly slugMax = CENTER_SITE_LIMITS.slugMax;
  protected readonly p = signal<TeacherProfileDto>(this.start());
  protected readonly busy = signal(false);
  protected readonly taken = signal(false);
  protected readonly problems = computed(() => teacherProblems(this.p()));
  protected readonly slugError = computed(() => {
    if (this.taken()) return this.i18n.t('cms.pages.slugTaken');
    return this.p().slug && this.problems().includes('slug') ? this.i18n.t('website.pages.slugInvalid') : null;
  });
  protected readonly photoRef = computed(() => (this.p().photoMediaId ? { mediaId: this.p().photoMediaId! } : null));
  protected readonly seo = computed(() => this.p().seo ?? emptyItemSeo());

  /** a profile never saved starts with the teacher's own name and an address from it */
  private start(): TeacherProfileDto {
    const p = structuredClone(this.ctx.data.profile);
    if (!p.displayName.ar.trim() && this.ctx.data.name) p.displayName = { ...p.displayName, ar: this.ctx.data.name };
    return { ...p, headline: p.headline ?? emptyL(), bio: p.bio ?? emptyL(), qualifications: p.qualifications ?? [] };
  }

  protected patch(v: Partial<TeacherProfileDto>): void {
    this.p.update((p) => ({ ...p, ...v }));
  }

  protected setName(v: L): void {
    const autoSlug = !this.p().slug || this.p().slug === centerSlugify(this.p().displayName.en);
    this.patch({ displayName: v, ...(autoSlug && v.en ? { slug: centerSlugify(v.en) } : {}) });
  }

  protected setSlug(v: string): void {
    this.taken.set(false);
    this.patch({ slug: v.trim().toLowerCase().replace(/^\/?(?:teachers\/)?/, '') });
  }

  /** a new photo needs the teacher's consent again */
  protected setPhoto(id: number | null): void {
    this.patch(id === this.p().photoMediaId ? {} : { photoMediaId: id, photoConsent: false, photoConsentAt: null, photoConsentBy: null });
  }

  protected setQual(i: number, v: L): void {
    this.p.update((p) => ({ ...p, qualifications: p.qualifications.map((q, j) => (j === i ? v : q)) }));
  }
  protected addQual(): void {
    this.p.update((p) => ({ ...p, qualifications: [...p.qualifications, emptyL()] }));
  }
  protected removeQual(i: number): void {
    this.p.update((p) => ({ ...p, qualifications: p.qualifications.filter((_, j) => j !== i) }));
  }

  protected setYears(v: string): void {
    const s = String(v ?? '').trim();
    this.patch({ yearsExperience: s === '' ? null : this.toInt(s) });
  }

  protected toInt(v: unknown): number {
    const n = parseInt(String(v ?? '').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)), 10);
    return Number.isFinite(n) ? n : 0;
  }

  protected async save(): Promise<void> {
    if (this.busy() || this.problems().length) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const saved = await firstValueFrom(this.api.saveTeacher(this.p().teacherId, teacherWrite(this.p())));
      this.toast.success(this.i18n.t('website.teachers.saved'));
      this.ctx.close(saved);
    } catch (e) {
      if (apiCode(e) === 'cms_slug_taken') this.taken.set(true);
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
