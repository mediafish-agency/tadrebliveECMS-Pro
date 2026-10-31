import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { FieldWidget } from '../../../engine/form/field';
import { FormShell } from '../../../engine/form/form-shell';
import { PLATFORM_SCOPE } from '../platform-api';
import { LeadActivities } from './lead-activities';

/**
 * /admin/leads/:id «العميل المحتمل» (docs/SAAS-DESIGN.md §5.6): the engine form of `lead` (contact, center, kind,
 * status, assignment) beside its follow-up column (LeadActivities: next follow-up, activities timeline, call /
 * WhatsApp / «إسناد إليّ» / «تحويل إلى مركز»). Also usable as FORM_OVERRIDES.lead (`recordId` input) so /m/lead/:id
 * opens the same page (features/views.ts).
 */
@Component({
  selector: 'ecms-lead-page',
  imports: [TranslocoPipe, FormShell, FieldWidget, LeadActivities],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-form-shell class="sectioned" model="lead" [recordId]="key()">
      <div class="grid">
        <div class="main">
          <section class="section">
            <h2 class="section-title">{{ 'platform.leads.contact' | transloco }}</h2>
            <div class="fields">
              <ecms-field name="name" />
              <ecms-field name="phoneE164" />
              <ecms-field name="email" />
              <ecms-field name="centerName" />
              <ecms-field name="governorate" />
              <ecms-field name="studentsRange" />
              <ecms-field name="preferredTime" />
              <ecms-field name="lang" />
            </div>
          </section>
          <section class="section">
            <h2 class="section-title">{{ 'platform.leads.pipeline' | transloco }}</h2>
            <div class="fields">
              <ecms-field name="status" />
              <ecms-field name="kind" />
              <ecms-field name="signupStage" />
              <ecms-field name="assignedTo" />
              <ecms-field name="number" />
              <ecms-field name="sourcePath" />
              <ecms-field name="createdAt" />
              <ecms-field name="lastInboundAt" />
              <ecms-field name="message" />
            </div>
          </section>
        </div>
        @if (leadId(); as id) { <ecms-lead-activities [leadId]="id" /> }
      </div>
    </ecms-form-shell>
  `,
  styles: `
    :host { display: block; --ecms-form-max: 1280px; }
    .grid { display: grid; grid-template-columns: minmax(0, 7fr) minmax(320px, 5fr); gap: var(--ecms-space-4); align-items: start; }
    .main { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .section { padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1); }
    .section-title { margin: 0 0 var(--ecms-space-4); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .fields ecms-field.wide { grid-column: 1 / -1; }
    /* on a phone the follow-up column (call / WhatsApp, the next appointment, the activities) comes first */
    @media (max-width: 1023.98px) { .grid { grid-template-columns: minmax(0, 1fr); } ecms-lead-activities { order: -1; } }
    @media (max-width: 719.98px) { .fields { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .section { padding: var(--ecms-space-4); } }
  `,
})
export class LeadPage {
  /** /leads/:id */
  readonly id = input<string | undefined>(undefined);
  /** FORM_OVERRIDES host (/m/lead/:id) */
  readonly recordId = input<string | undefined>(undefined);
  protected readonly key = computed(() => this.recordId() ?? this.id() ?? 'new');
  protected readonly leadId = computed(() => {
    const n = Number(this.key());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
