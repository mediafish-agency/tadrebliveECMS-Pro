import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { RESERVED_SLUGS, TENANT_STATUS, TID, tenantModel, type CreateTenantRequest, type CreateTenantResponse, type ProvisionStatus } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { egMobileValidator, slugValidator, slugify, toE164 } from '../../core/forms/eg-validators';
import { I18nService } from '../../core/i18n/i18n.service';
import { CopyButton } from '../../core/ui/copy-button';
import { PageHeader } from '../../core/ui/page-header';
import { PLATFORM_SCOPE, PlatformApi } from './platform-api';
import { ProvisionChecklist } from './provision-checklist';

type Phase = 'form' | 'provisioning' | 'failed' | 'done';

const notReserved = (c: AbstractControl): ValidationErrors | null => (RESERVED_SLUGS.includes(String(c.value)) ? { reserved: true } : null);
const POLL_MS = 1000;
const MAX_POLLS = 180;

/** OWNER: F1. /centers/new — create a center and follow provisioning live; then hand over the owner's credentials. */
@Component({
  selector: 'ecms-create-center',
  imports: [
    ReactiveFormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule,
    MatSelectModule, TranslocoPipe, CopyButton, PageHeader, ProvisionChecklist,
  ],
  providers: [PLATFORM_SCOPE],
  templateUrl: './create-center.page.html',
  styleUrl: './create-center.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateCenterPage {
  protected readonly TID = TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  protected readonly plans = tenantModel.fields['plan']?.options ?? [];
  private api = inject(PlatformApi);
  private toast = inject(Toast);
  private clipboard = inject(Clipboard);
  private destroyed = false;

  readonly form = inject(NonNullableFormBuilder).group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: ['', [Validators.maxLength(120)]],
    slug: ['', [Validators.required, slugValidator, notReserved]],
    plan: this.fbPlan(),
    ownerName: ['', [Validators.required, Validators.maxLength(120)]],
    ownerPhone: ['', [Validators.required, egMobileValidator]],
    ownerPassword: ['', [Validators.minLength(8)]],
  });
  private slugTouched = false;
  private slugValue = toSignal(this.form.controls.slug.valueChanges, { initialValue: '' });

  readonly phase = signal<Phase>('form');
  readonly submitting = signal(false);
  readonly result = signal<CreateTenantResponse | null>(null);
  readonly status = signal<ProvisionStatus | null>(null);
  /** Tenant status option (label + color) of the provisioned center. */
  readonly statusOption = computed(() => TENANT_STATUS.find((o) => o.value === this.status()?.status) ?? null);
  readonly slugPreview = computed(() => `${this.slugValue() || 'slug'}.${this.ctx.platformHost()}`);
  readonly centerUrl = computed(() => {
    const r = this.result();
    return r?.url || this.status()?.url || (r ? `https://${r.slug}.${this.ctx.platformHost()}` : '');
  });

  constructor() {
    this.form.controls.nameEn.valueChanges.subscribe((name) => {
      if (!this.slugTouched) this.form.controls.slug.setValue(slugify(name), { emitEvent: true });
    });
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
  }

  private fbPlan() {
    return inject(NonNullableFormBuilder).control<'trial' | 'basic' | 'pro'>('trial');
  }

  onSlugInput(ev: Event) {
    this.slugTouched = true;
    const el = ev.target as HTMLInputElement;
    const clean = el.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (clean !== el.value) this.form.controls.slug.setValue(clean);
  }

  slugError(): string {
    const c = this.form.controls.slug;
    if (c.hasError('required')) return 'errors.required';
    if (c.hasError('reserved')) return 'platform.create.slugReserved';
    return 'errors.slug';
  }

  async submit() {
    if (this.submitting()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const body: CreateTenantRequest = {
      slug: v.slug,
      nameAr: v.nameAr.trim(),
      nameEn: v.nameEn.trim() || null,
      plan: v.plan,
      ownerName: v.ownerName.trim(),
      ownerPhone: toE164(v.ownerPhone) ?? v.ownerPhone,
      ...(v.ownerPassword ? { ownerPassword: v.ownerPassword } : {}),
    };
    this.submitting.set(true);
    try {
      const res = await firstValueFrom(this.api.createTenant(body));
      this.result.set({ ...res, ownerPassword: res.ownerPassword || v.ownerPassword });
      this.status.set(res.status ?? null);
      this.phase.set('provisioning');
      await this.follow(res.tenantId);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.submitting.set(false);
    }
  }

  async retry() {
    const r = this.result();
    if (!r) return;
    try {
      await firstValueFrom(this.api.action(r.tenantId, 'retry'));
      this.phase.set('provisioning');
      await this.follow(r.tenantId);
    } catch (e) {
      this.toast.error(e);
    }
  }

  /** Poll the provisioning status every second until it is active or failed. */
  private async follow(tenantId: number) {
    for (let i = 0; i < MAX_POLLS && !this.destroyed; i++) {
      const current = this.status();
      if (current?.status === 'active') return this.phase.set('done');
      if (current?.status === 'failed') return this.phase.set('failed');
      if (i > 0 || !current) await delay(POLL_MS);
      try {
        this.status.set(await firstValueFrom(this.api.status(tenantId)));
      } catch (e) {
        this.toast.error(e);
        return this.phase.set('failed');
      }
    }
  }

  copyAll() {
    const r = this.result();
    if (!r) return;
    const text = this.i18n.t('platform.create.shareText', {
      name: this.form.controls.ownerName.value,
      center: this.form.controls.nameAr.value,
      url: this.centerUrl(),
      login: r.ownerLogin,
      password: r.ownerPassword,
    });
    if (this.clipboard.copy(text)) this.toast.success(this.i18n.t('common.copied'));
  }

  another() {
    this.form.reset({ plan: 'trial' });
    this.slugTouched = false;
    this.result.set(null);
    this.status.set(null);
    this.phase.set('form');
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
