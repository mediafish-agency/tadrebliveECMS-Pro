import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, userCan } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe, PhonePipe } from '../../core/i18n/pipes';
import { encodeJson } from '../../engine/domain/url-state';
import { FieldWidget } from '../../engine/form/field';
import { FormShell } from '../../engine/form/form-shell';
import { FormStore } from '../../engine/form/form-store';
import { inquiryWhatsapp, prefillDefaults, studentDefaultsFrom } from './inquiry-model';
import { WEBSITE_ROUTES_PENDING, type SiteInquiryStudentPrefill } from './website-contracts';

/**
 * A website inquiry «طلب التحاق» (FORM_OVERRIDES['site-inquiry'], docs/SAAS-DESIGN.md §6 «Inquiries»): the engine form
 * of `site-inquiry` (the request as sent — read only — and the follow-up: status, assignee, notes, the registered
 * student) with the front desk's actions on top: call, WhatsApp, and «تسجيل طالب جديد بهذه البيانات», which opens the
 * student form prefilled (nothing is created until the student form is saved).
 */
@Component({
  selector: 'ecms-website-inquiry-form',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, LabelPipe, PhonePipe, FieldWidget, FormShell],
  providers: [FormStore, provideTranslocoScope('website')],
  template: `
    <ecms-form-shell class="sectioned" model="site-inquiry" [recordId]="recordId()">
      @if (record()) {
        <div formHeader class="actions" role="group" [attr.aria-label]="'website.inquiries.actions' | transloco">
          @if (phone(); as p) {
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.phone" [href]="'tel:' + p"><bdi dir="ltr">{{ p | phone }}</bdi></a>
          }
          @if (whatsapp(); as w) {
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.message-circle" [href]="w" target="_blank" rel="noopener noreferrer">{{ 'website.inquiries.whatsapp' | transloco }}</a>
          }
          @if (studentLink(); as s) {
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.graduation-cap" [routerLink]="s">{{ 'website.inquiries.openStudent' | transloco }}</a>
          } @else if (canRegister()) {
            <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.user-plus" [loading]="opening()" [attr.data-testid]="TID.website.inquiryRegister"
                    (click)="register()">
              {{ 'website.inquiries.register' | transloco }}</button>
          }
          <span class="note"><tui-icon icon="@tui.info" />{{ 'website.inquiries.registerHint' | transloco }}</span>
        </div>
      }
      @for (s of sections; track $index) {
        <section class="section">
          <h2 class="section-title">{{ s.label | l }}</h2>
          <div class="grid">
            @for (f of s.fields; track f) { <ecms-field [name]="f" [class.wide]="f === 'message' || f === 'notes'" /> }
          </div>
        </section>
      }
    </ecms-form-shell>
  `,
  styles: `
    :host { display: block; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .note { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .note tui-icon { font-size: 14px; }
    .section { padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1); }
    .section-title { margin: 0 0 var(--ecms-space-4); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .grid .wide { grid-column: 1 / -1; }
    @media (max-width: 719.98px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .section { padding: var(--ecms-space-4); } .note { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InquiryForm {
  protected readonly TID = TID;
  /** 'new' or the numeric id (passed by the engine's form host) */
  readonly recordId = input.required<string>();
  private readonly store = inject(FormStore);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly i18n = inject(I18nService);
  private readonly http = inject(HttpClient);
  protected readonly opening = signal(false);

  protected readonly sections = [
    { label: { ar: 'الطلب', en: 'Request' }, fields: ['kind', 'createdAt', 'studentName', 'guardianName', 'phoneE164', 'guardianPhoneE164', 'gradeId', 'subjectId', 'groupId', 'sourcePath', 'message'] },
    { label: { ar: 'المتابعة', en: 'Follow-up' }, fields: ['assignedTo', 'studentId', 'closedAt', 'notes'] },
  ];

  protected readonly record = computed(() => this.store.record());
  protected readonly phone = computed(() => {
    const r = this.record();
    const p = r?.['phoneE164'] ?? r?.['guardianPhoneE164'];
    return typeof p === 'string' && p ? p : null;
  });
  protected readonly whatsapp = computed(() => inquiryWhatsapp(this.phone()));
  protected readonly studentLink = computed(() => {
    const s = this.record()?.['studentId'];
    const id = s && typeof s === 'object' ? (s as { id?: number }).id : typeof s === 'number' ? s : null;
    return id ? ['/m/student', id] : null;
  });
  protected readonly canRegister = computed(() => userCan(this.auth.user(), 'student:create'));

  /**
   * «تسجيل طالب جديد بهذه البيانات»: the student form, prefilled with A5's prefill (GET inquiries/:id/prefill), or
   * with what this record holds when the server has no prefill yet; the inquiry is linked by the staff afterwards.
   */
  protected async register(): Promise<void> {
    const r = this.record();
    if (!r || this.opening()) return;
    this.opening.set(true);
    let defaults: Record<string, unknown>;
    try {
      const p = await firstValueFrom(this.http.get<SiteInquiryStudentPrefill>(WEBSITE_ROUTES_PENDING.inquiryPrefill(r.id)));
      defaults = prefillDefaults(p);
    } catch {
      defaults = studentDefaultsFrom(r, this.i18n.t('website.inquiries.studentNote', { id: r.id }));
    } finally {
      this.opening.set(false);
    }
    void this.router.navigate(['/m/student/new'], { queryParams: { defaults: encodeJson(defaults) } });
  }
}
