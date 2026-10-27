import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSegmented, TuiSelect, TuiSwitch } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  API, MUTABLE_CATEGORIES, PEOPLE_TID, POS_PERMS, STAFF_NAME_LIMITS, TID, normalizeStaffName, type Lang, type MutableCategory, type MyProfile,
  type MyProfilePatch, type NotifCategory, type UserSettings, type UserSettingsPatch,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { formState } from '../../core/forms/form-state';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LoginPipe } from '../../core/i18n/pipes';
import { PAGE_SIZES, UserPrefs } from '../../core/prefs/user-prefs.service';
import { PageHeader } from '../../core/ui/page-header';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { DesktopNotifier } from '../../core/notifications/desktop-notifier';
import { SETTINGS_SCOPE } from './center/center-section.base';
import { ChangePasswordDialog } from './change-password.dialog';
import { MyDevices } from './devices/my-devices';
import { LabelFor } from '../../engine/form/label-for';
import { AvatarEditor } from '../../shared/avatar/avatar-editor';
import { myAvatarEndpoints } from '../../shared/avatar/avatar-api';
import { UserAvatar } from '../../shared/ui/user-avatar';

interface HomeOption {
  value: string;
  label: string;
  /** offered when the user has ANY of these (none = always) */
  perms?: readonly string[];
}

const TENANT_HOMES: readonly HomeOption[] = [
  { value: '/', label: 'settings.me.homeDashboard' },
  { value: '/attendance', label: 'settings.me.homeAttendance', perms: ['attendance:mark'] },
  { value: '/m/student', label: 'settings.me.homeStudents', perms: ['student:read'] },
  // «شاشة الاستقبال» (a front-desk PC that opens on the reception screen)
  { value: '/pos', label: 'settings.me.homePos', perms: POS_PERMS },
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
    /** on = receive the category (UserSettings.notificationPrefs.muted holds the ones switched off) */
    notif: fb.group({
      money: [true],
      attendance: [true],
      groups: [true],
      system: [true],
      desktop: [false],
    }),
  });

/** Categories that always arrive: shown as switched on and disabled. */
const ALWAYS_ON: readonly NotifCategory[] = ['account', 'announcement'];

/** Lucide icon per notification category (the prefs rows). */
const CATEGORY_ICON: Record<NotifCategory, string> = {
  money: 'banknote', attendance: 'clipboard-check', groups: 'users', system: 'settings', account: 'shield-check', announcement: 'megaphone',
};

/**
 * OWNER: F1. /settings/me — the signed-in user's preferences + password; on a center host also their own name (the
 * pencil: inline, PATCH API.me.profile) and «الصورة الشخصية» with the portal consent (shared/avatar), the top bar
 * following at once (auth.patchUser).
 */
@Component({
  selector: 'ecms-my-settings',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiButton, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TuiButtonLoading,
    TuiChevron, TuiSegmented, TuiSelect, TuiSwitch, PageHeader, LoginPipe, MyDevices, AvatarEditor, UserAvatar,
    // the two selects' labels name their inputs (Taiga 5.26 leaves `for` empty inside <tui-textfield>: axe «label»)
    LabelFor,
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
  protected readonly desktop = inject(DesktopNotifier);
  protected readonly mutable = MUTABLE_CATEGORIES;
  protected readonly alwaysOn = ALWAYS_ON;
  protected readonly categoryIcon = CATEGORY_ICON;
  /** the always-on rows: a disabled switch needs a control too (a Taiga switch without one is inert) */
  protected readonly alwaysOnControl = new FormControl({ value: true, disabled: true }, { nonNullable: true });

  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  readonly saving = signal(false);
  protected readonly PTID = PEOPLE_TID;
  private readonly http = inject(HttpClient);
  /** «الصورة الشخصية» and the name (center hosts; null while loading or on the platform host) */
  readonly profile = signal<MyProfile | null>(null);
  protected readonly avatarApi = myAvatarEndpoints(this.http);
  protected readonly nameMax = STAFF_NAME_LIMITS.max;
  readonly nameForm = new FormGroup({ name: new FormControl('', { nonNullable: true }) });
  readonly editingName = signal(false);
  readonly savingName = signal(false);
  readonly nameError = signal(false);
  readonly homeLabel = (v: string | null) => {
    const h = this.homes().find((x) => x.value === v);
    return h ? this.i18n.t(h.label) : '';
  };
  readonly pageSizeLabel = (n: number | null) => (n ? String(n) : '');
  readonly homes = computed(() => {
    this.auth.user();
    return (this.ctx.isPlatform() ? PLATFORM_HOMES : TENANT_HOMES).filter((h) => !h.perms?.length || this.auth.canAny(...h.perms));
  });

  constructor() {
    if (!this.ctx.isPlatform()) void this.loadProfile();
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
      notif: {
        ...(Object.fromEntries(MUTABLE_CATEGORIES.map((c) => [c, !s.notificationPrefs.muted.includes(c)])) as Record<MutableCategory, boolean>),
        desktop: s.notificationPrefs.desktop,
      },
    });
  }

  /**
   * Turning desktop alerts on asks the browser for permission right away (this runs in the click); when the browser
   * refuses, the switch goes back off and the row says how to allow it.
   */
  async onDesktopToggle(on: boolean) {
    if (!on) return;
    const ctrl = this.form.controls.notif.controls.desktop;
    if ((await this.desktop.request()) !== 'granted') ctrl.setValue(false);
  }

  discard() {
    this.reset(this.prefs.settings());
  }

  async save() {
    const { notif, ...v } = this.form.getRawValue();
    const patch: UserSettingsPatch = {
      ...v,
      pageSize: Number(v.pageSize),
      notificationPrefs: { muted: MUTABLE_CATEGORIES.filter((c) => !notif[c]), desktop: notif.desktop },
    };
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

  private async loadProfile(): Promise<void> {
    try {
      this.onProfile(await firstValueFrom(this.http.get<MyProfile>(API.me.profile)));
    } catch (e) {
      this.toast.error(e);
    }
  }

  /** a new profile (a photo, the consent, the name): shown here, and the top bar's name and avatar follow */
  onProfile(p: MyProfile): void {
    this.profile.set(p);
    this.auth.patchUser({ name: p.name, avatar: p.avatar });
  }

  editName(current: string): void {
    this.nameForm.controls.name.setValue(current);
    this.nameError.set(false);
    this.editingName.set(true);
  }

  async saveName(): Promise<void> {
    const name = normalizeStaffName(this.nameForm.controls.name.value);
    this.nameError.set(!name);
    if (!name || this.savingName()) return;
    if (name === this.profile()?.name) {
      this.editingName.set(false);
      return;
    }
    this.savingName.set(true);
    try {
      this.onProfile(await firstValueFrom(this.http.patch<MyProfile>(API.me.profile, { name } satisfies MyProfilePatch)));
      this.editingName.set(false);
      this.toast.success(this.i18n.t('settings.me.nameSaved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.savingName.set(false);
    }
  }

  changePassword() {
    void this.dialogs.open<boolean>(ChangePasswordDialog, { label: this.i18n.t('settings.me.pwd.title'), size: 's' });
  }
}
