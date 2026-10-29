import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CENTER_SITE_LIMITS, TID, emptyItemSeo, type GroupPublicDto, type L } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { apiCode } from '../../shared/site-editor/draft-saver';
import { MediaField } from '../../shared/site-editor/media-field';
import { MediaStore } from '../../shared/site-editor/media-store';
import { ItemSeo } from './item-seo';
import { centerSlugify } from './new-page.dialog';
import { groupProblems, groupWrite } from './profile-model';
import { WebsiteApi } from './website-api';

export interface GroupDialogData {
  group: GroupPublicDto;
  /** the group's name in the center's records (a suggestion for the public title) */
  name: string;
  /** the site's «إظهار الرسوم» (what «حسب إعدادات الموقع» means) */
  siteShowsFees: boolean;
}

type FeeChoice = 'inherit' | 'show' | 'hide';
const FEE_CHOICES: readonly FeeChoice[] = ['inherit', 'show', 'hide'];
const feeOf = (v: boolean | null): FeeChoice => (v === null ? 'inherit' : v ? 'show' : 'hide');
const feeValue = (c: FeeChoice): boolean | null => (c === 'inherit' ? null : c === 'show');

/**
 * How a group shows as a public course «المجموعات الدراسية» (docs/SAAS-DESIGN.md §6): the public title and text, the
 * cover, the address /courses/<address>, the fee (hidden by default: «حسب إعدادات الموقع») and the order. The days and
 * times, the teacher, the grade and the seat bucket come from the group itself; never its room, roster or counts.
 */
@Component({
  selector: 'ecms-website-group-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiSegmented, TuiSwitch, TuiTextfield, BilingualText, MediaField, ItemSeo],
  providers: [MediaStore],
  template: `
    <div class="dialog-form">
      <label class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="g().visible" (ngModelChange)="patch({ visible: !!$event })" [attr.data-testid]="TID.website.settingsField('group-visible')" />
        <span class="sw-text">{{ 'website.groups.visible' | transloco }}<small>{{ 'website.groups.visibleHint' | transloco }}</small></span>
      </label>
      <ecms-bilingual-text [label]="'website.groups.publicTitle' | transloco" [value]="g().title" [max]="120" [required]="true" path="group.title"
                           [missing]="{ ar: !g().title.ar.trim(), en: false }" (valueChange)="setTitle($event)" />
      <ecms-bilingual-text kind="textarea" [label]="'website.groups.description' | transloco" [value]="g().description" [max]="2000" path="group.description"
                           (valueChange)="patch({ description: $event })" />
      <div class="field">
        <tui-textfield iconStart="@tui.link" [invalid]="!!slugError()">
          <label tuiLabel>{{ 'website.slug' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [maxLength]="slugMax" [ngModel]="g().slug" (ngModelChange)="setSlug($event)"
                 [attr.data-testid]="TID.website.settingsField('group-slug')" />
        </tui-textfield>
        @if (slugError()) { <tui-error [error]="slugError()" /> }
        @else { <small class="field-hint">{{ 'website.pages.addressWillBe' | transloco }} <bdi dir="ltr">/courses/{{ g().slug || '…' }}</bdi></small> }
      </div>
      <ecms-media-field [label]="'website.groups.cover' | transloco" [value]="coverRef()" path="group.cover" (valueChange)="patch({ coverMediaId: $event?.mediaId ?? null })" />
      <div class="field">
        <span class="field-label">{{ 'website.groups.fee' | transloco }}</span>
        <tui-segmented size="s" [activeItemIndex]="feeChoices.indexOf(fee())" (activeItemIndexChange)="patch({ showFee: feeValue(feeChoices[$event]!) })">
          @for (c of feeChoices; track c) { <button type="button">{{ ('website.groups.fee_' + c) | transloco }}</button> }
        </tui-segmented>
        <small class="field-hint">{{ (ctx.data.siteShowsFees ? 'website.groups.feeSiteShows' : 'website.groups.feeSiteHides') | transloco }}</small>
      </div>
      <tui-textfield class="sort">
        <label tuiLabel>{{ 'website.sort' | transloco }}</label>
        <input tuiInput dir="ltr" inputmode="numeric" autocomplete="off" [ngModel]="g().sort" (ngModelChange)="patch({ sort: toInt($event) })" />
      </tui-textfield>
      <!-- SEO-B: the course page in search results -->
      <ecms-item-seo [value]="seo()" testId="group-seo" (valueChange)="patch({ seo: $event })" />
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [loading]="busy()" [disabled]="problems().length > 0"
                [attr.data-testid]="TID.website.settingsField('group-save')" (click)="save()">{{ 'common.save' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .field { display: flex; flex-direction: column; gap: 4px; }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .sort { max-inline-size: 200px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<GroupDialogData, GroupPublicDto>();
  private readonly api = inject(WebsiteApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly slugMax = CENTER_SITE_LIMITS.slugMax;
  protected readonly feeChoices = FEE_CHOICES;
  protected readonly feeValue = feeValue;
  protected readonly g = signal<GroupPublicDto>(this.start());
  protected readonly busy = signal(false);
  protected readonly taken = signal(false);
  protected readonly fee = computed(() => feeOf(this.g().showFee));
  protected readonly problems = computed(() => groupProblems(this.g()));
  protected readonly slugError = computed(() => {
    if (this.taken()) return this.i18n.t('cms.pages.slugTaken');
    return this.g().slug && this.problems().includes('slug') ? this.i18n.t('website.pages.slugInvalid') : null;
  });
  protected readonly coverRef = computed(() => (this.g().coverMediaId ? { mediaId: this.g().coverMediaId! } : null));
  protected readonly seo = computed(() => this.g().seo ?? emptyItemSeo());

  private start(): GroupPublicDto {
    const g = structuredClone(this.ctx.data.group);
    if (!g.title.ar.trim() && this.ctx.data.name) g.title = { ...g.title, ar: this.ctx.data.name };
    return g;
  }

  protected patch(v: Partial<GroupPublicDto>): void {
    this.g.update((g) => ({ ...g, ...v }));
  }

  protected setTitle(v: L): void {
    const autoSlug = !this.g().slug || this.g().slug === centerSlugify(this.g().title.en);
    this.patch({ title: v, ...(autoSlug && v.en ? { slug: centerSlugify(v.en) } : {}) });
  }

  protected setSlug(v: string): void {
    this.taken.set(false);
    this.patch({ slug: v.trim().toLowerCase().replace(/^\/?(?:courses\/)?/, '') });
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
      const saved = await firstValueFrom(this.api.saveGroup(this.g().groupId, groupWrite(this.g())));
      this.toast.success(this.i18n.t('website.groups.saved'));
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
