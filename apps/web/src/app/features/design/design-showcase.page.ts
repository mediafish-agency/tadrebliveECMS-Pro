import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiDay } from '@taiga-ui/cdk';
import {
  TuiButton, TuiCalendar, TuiCell, TuiDataList, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield,
  TuiCheckbox, TuiRadio, TuiFilterByInputPipe, TuiTitle, tuiCellOptionsProvider,
} from '@taiga-ui/core';
import {
  TuiAvatar, TuiBadge, TuiBadgeNotification, TuiButtonLoading, TuiChevron, TuiChip, TuiComboBox, TuiDataListWrapper, TuiFiles,
  TuiInputDate, TuiInputNumber, TuiPagination, TuiProgress, TuiSegmented, TuiSelect, TuiSkeleton, TuiStatus, TuiStepper,
  TuiSwitch, TuiTabs,
} from '@taiga-ui/kit';
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout';
import { ECMS_CARD_OPTIONS } from '../../core/ui/card-options';
import { MaskitoDirective } from '@maskito/angular';
import type { MaskitoOptions } from '@maskito/core';
import { normalizeEgMobile } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ThemeService } from '../../core/theme/theme.service';
import { Toast } from '../../core/feedback/toast.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { TimeInput } from '../../shared/ui/time-input';
import { EmptyState } from '../../shared/ui/empty-state';
import { KpiCard } from '../../shared/ui/kpi-card';
import { PageHeader } from '../../core/ui/page-header';
import { ShowcaseDialog } from './showcase-dialog';

interface Opt { id: number; name: string }

/** Egyptian mobile: 01[0125] + 8 digits, typed as "010 1234 5678". */
export const EG_MOBILE_MASK: MaskitoOptions = {
  mask: [/0/, /1/, /[0125]/, ' ', /\d/, /\d/, /\d/, /\d/, ' ', /\d/, /\d/, /\d/, /\d/],
};

/** DEV-ONLY design system showcase: every approved Taiga recipe in the tadreb.live theme (see docs/DESIGN.md). */
@Component({
  selector: 'ecms-design-showcase',
  imports: [
    JsonPipe, ReactiveFormsModule, TuiButton, TuiCalendar, TuiCell, TuiDataList, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput,
    TuiLabel, TuiLoader, TuiTextfield, TuiCheckbox, TuiRadio, TuiFilterByInputPipe, TuiTitle, TuiAvatar, TuiBadge, TuiBadgeNotification,
    TuiButtonLoading, TuiChevron, TuiChip, TuiComboBox, TuiDataListWrapper, TuiFiles, TuiInputDate, TuiInputNumber, TuiPagination,
    TuiProgress, TuiSegmented, TuiSelect, TuiSkeleton, TuiStatus, TuiStepper, TuiSwitch, TuiTabs, TuiCardLarge, TuiHeader,
    MaskitoDirective, TimeInput, EmptyState, KpiCard, PageHeader,
  ],
  providers: [ECMS_CARD_OPTIONS, tuiCellOptionsProvider({ size: 'm' })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './design-showcase.page.html',
  styleUrl: './design-showcase.page.scss',
})
export class DesignShowcasePage {
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly dialogs = inject(EcmsDialogs);

  protected readonly grades: Opt[] = [
    { id: 1, name: 'الأول الثانوي' }, { id: 2, name: 'الثاني الثانوي' }, { id: 3, name: 'الثالث الثانوي' }, { id: 4, name: 'الثالث الإعدادي' },
  ];
  protected readonly gradeName = (id: number | null) => this.grades.find((g) => g.id === id)?.name ?? '';
  protected readonly byName = (o: Opt) => o.name;
  protected readonly byId = (a: Opt, b: Opt) => a?.id === b?.id;
  protected readonly mobileMask = EG_MOBILE_MASK;
  /** a sample of the app's Lucide set (scripts/codemod-lucide.map.mjs) */
  protected readonly icons = [
    'graduation-cap', 'users', 'calendar', 'clipboard-check', 'banknote', 'receipt-text', 'hand-coins', 'message-circle',
    'book-user', 'book-open', 'layers', 'door-open', 'settings', 'shield-user', 'building-2', 'globe',
    'plus', 'pencil', 'trash-2', 'search', 'funnel', 'download', 'file-up', 'printer',
  ];

  protected readonly form = new FormGroup({
    nameAr: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    phone: new FormControl('', { nonNullable: true, validators: [Validators.required, (c) => (normalizeEgMobile(c.value) ? null : { egPhone: true })] }),
    gradeId: new FormControl<number | null>(null, Validators.required),
    teacher: new FormControl<Opt | null>(null),
    birthdate: new FormControl<string | null>('2009-03-14'),
    startTime: new FormControl<string | null>('16:00'),
    fee: new FormControl<number | null>(300),
    active: new FormControl(true, { nonNullable: true }),
    notify: new FormControl(false, { nonNullable: true }),
    gender: new FormControl('male', { nonNullable: true }),
    view: new FormControl('list', { nonNullable: true }),
    file: new FormControl<File | null>(null),
  });
  protected readonly maxDate = TuiDay.currentLocal();
  protected readonly tab = signal(0);
  protected readonly step = signal(1);
  protected readonly page = signal(2);
  protected readonly menuOpen = signal(false);
  protected readonly saving = signal(false);
  protected readonly loading = signal(true);
  protected readonly isRtl = computed(() => this.i18n.dir() === 'rtl');

  protected touchAll() { this.form.markAllAsTouched(); }
  protected save() {
    this.saving.set(true);
    setTimeout(() => { this.saving.set(false); this.toast.success(this.i18n.lang() === 'ar' ? 'تم الحفظ ✓' : 'Saved ✓'); }, 900);
  }
  protected async ask() {
    const ok = await this.confirm.ask({ title: 'هل تريد حذف هذا الطالب؟', message: 'لا يمكن التراجع عن الحذف.', danger: true });
    this.toast.info(ok ? 'confirmed' : 'cancelled');
  }
  protected async openDialog() {
    const r = await this.dialogs.open<string, { name: string }>(ShowcaseDialog, { data: { name: 'أحمد محمد علي' }, label: 'تحصيل دفعة', size: 'm' });
    if (r) this.toast.success(r);
  }
  protected err() { this.toast.error({ error: { code: 'x', message: { ar: 'حدث خطأ. حاول مرة أخرى.', en: 'Something went wrong' } } }); }
}
