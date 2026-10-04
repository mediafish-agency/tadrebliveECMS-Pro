import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiAvatar, TuiButtonLoading, TuiChevron, TuiSegmented, TuiSelect, TuiSwitch } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID, type Lang, type UserSettings } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { formState } from '../../core/forms/form-state';
import { I18nService } from '../../core/i18n/i18n.service';
import { LoginPipe } from '../../core/i18n/pipes';
import { PAGE_SIZES, UserPrefs } from '../../core/prefs/user-prefs.service';
import { PageHeader } from '../../core/ui/page-header';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { initialsOf } from '../../core/layout/user-menu';
import { SETTINGS_SCOPE } from './center/center-section.base';
import { ChangePasswordDialog } from './change-password.dialog';

interface HomeOption {
  value: string;
  label: string;
  perm?: string;
}

const TENANT_HOMES: readonly HomeOption[] = [
  { value: '/', label: 'settings.me.homeDashboard' },
  { value: '/attendance', label: 'settings.me.homeAttendance', perm: 'attendance:mark' },
  { value: '/m/student', label: 'settings.me.homeStudents', perm: 'student:read' },
];
const PLATFORM_HOMES: readonly HomeOption[] = [{ value: '/m/tenant', label: 'settings.me.homeCenters' }];

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    lang: fb.control<Lang>('ar'),
    numerals: fb.control<UserSettings['numerals']>('latn'),
    theme: fb.control<UserSettings['theme']>('light'),
    density: fb.control<UserSettings['density']>('comfortable'),
    pageSize: [80],
    home: ['/'],
    sidebarCollapsed: [false],
  });

/** OWNER: F1. /settings/me — the signed-in user's preferences + password. */
@Component({
  selector: 'ecms-my-settings',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield, TuiAvatar, TuiButtonLoading,
    TuiChevron, TuiSegmented, TuiSelect, TuiSwitch, PageHeader, LoginPipe,
  ],
  providers: [SETTINGS_SCOPE],
  templateUrl: './my-settings.page.html',
  styleUrl: './my-settings.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MySettingsPage {
  protected readonly TID = TID;
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly ctx = inject(AppContext);
  protected readonly auth = inject(AuthService);
  private prefs = inject(UserPrefs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private dialogs = inject(EcmsDialogs);

  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  readonly saving = signal(false);
  readonly initials = computed(() => initialsOf(this.auth.user()?.name ?? ''));
  readonly homeLabel = (v: string | null) => {
    const h = this.homes().find((x) => x.value === v);
    return h ? this.i18n.t(h.label) : '';
  };
  readonly pageSizeLabel = (n: number | null) => (n ? String(n) : '');
  readonly homes = computed(() => {
    this.auth.user();
    return (this.ctx.isPlatform() ? PLATFORM_HOMES : TENANT_HOMES).filter((h) => !h.perm || this.auth.can(h.perm));
  });

  constructor() {
    effect(() => {
      const s = this.prefs.settings();
      untracked(() => {
        if (!this.state.dirty()) this.reset(s);
      });
    });
  }

  private reset(s: UserSettings) {
    const homes = this.homes().map((h) => h.value);
    this.form.reset({
      lang: s.lang,
      numerals: s.numerals,
      theme: s.theme,
      density: s.density,
      pageSize: PAGE_SIZES.includes(s.pageSize as (typeof PAGE_SIZES)[number]) ? s.pageSize : 80,
      home: homes.includes(s.home) ? s.home : (homes[0] ?? '/'),
      sidebarCollapsed: s.sidebarCollapsed,
    });
  }

  discard() {
    this.reset(this.prefs.settings());
  }

  async save() {
    const v = this.form.getRawValue();
    const patch: Partial<UserSettings> = { ...v, pageSize: Number(v.pageSize) };
    this.saving.set(true);
    try {
      await this.prefs.save(patch);
      this.form.markAsPristine();
      this.toast.success(this.i18n.t('settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  changePassword() {
    void this.dialogs.open<boolean>(ChangePasswordDialog, { label: this.i18n.t('settings.me.pwd.title'), size: 's' });
  }
}
