import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon, TuiLabel, TuiButton, TuiTextfield } from '@taiga-ui/core';
import { TuiChip, TuiTextarea } from '@taiga-ui/kit';
import { map, startWith } from 'rxjs';
import {
  DEFAULT_REMINDER_TEMPLATES, REMINDER_KINDS, REMINDER_MESSAGE_MAX, REMINDER_PLACEHOLDERS, reminderTemplate, reminderTooLong, renderTemplate,
  sampleReminderVars, unknownPlaceholders, type CenterSettings, type ReminderKind,
} from '@ecms/shared';
import { LabelPipe, NumPipe } from '../../../core/i18n/pipes';
import { formState } from '../../../core/forms/form-state';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';
import { insertToken, templatePatch } from './whatsapp-template';

/** Same limit as the API (center_settings.wa*Template). */
const TEMPLATE_MAX = 1000;

const CONTROL: Record<ReminderKind, 'waAbsenceTemplate' | 'waDueTemplate'> = { absence: 'waAbsenceTemplate', due: 'waDueTemplate' };

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    waAbsenceTemplate: ['', [Validators.required, Validators.maxLength(TEMPLATE_MAX)]],
    waDueTemplate: ['', [Validators.required, Validators.maxLength(TEMPLATE_MAX)]],
  });
type WhatsappForm = ReturnType<typeof buildForm>;

/**
 * /settings/center/whatsapp — the texts of the WhatsApp reminders (absence / money due): placeholder chips insert
 * `{key}` at the cursor, a live preview renders the text with sample data, «استعادة النص الأصلي» restores the default.
 */
@Component({
  selector: 'ecms-whatsapp-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiChip, TuiIcon, TuiLabel, TuiTextarea, TuiTextfield, LabelPipe, NumPipe, SettingsSection],
  template: `
    <ecms-settings-section icon="message-circle" [title]="'settings.center.sections.whatsapp' | transloco" [hint]="'settings.center.hints.whatsapp' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="templates" [formGroup]="form" (ngSubmit)="save()">
        @for (k of kinds; track k) {
          <section class="tpl" [attr.aria-labelledby]="'wa-tpl-' + k">
            <header class="tpl-head">
              <h3 [id]="'wa-tpl-' + k">{{ 'settings.center.waTemplates.' + k | transloco }}</h3>
              <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.rotate-ccw" (click)="reset(k)"
                      [disabled]="isDefault()[k]" [attr.data-testid]="'wa-reset-' + k">{{ 'settings.center.waTemplates.reset' | transloco }}</button>
            </header>

            <div class="chips" role="group" [attr.aria-label]="'settings.center.waTemplates.placeholders' | transloco">
              <span class="chips-hint">{{ 'settings.center.waTemplates.placeholders' | transloco }}</span>
              @for (p of placeholders[k]; track p.key) {
                <button tuiChip type="button" size="s" class="ph" (mousedown)="$event.preventDefault()" (click)="insert(k, p.key, ta)"
                        [attr.data-testid]="'wa-ph-' + k + '-' + p.key">
                  <tui-icon icon="@tui.plus" class="ph-ico" />{{ p.label | l }}
                </button>
              }
            </div>

            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'settings.center.waTemplates.text' | transloco }}</label>
                <textarea #ta tuiTextarea [formControlName]="control[k]" [min]="4" [max]="9" [attr.maxlength]="max" dir="auto"
                          [attr.data-testid]="'wa-template-' + k"></textarea>
              </tui-textfield>
              @if (unknown()[k].length) {
                <p class="warn" role="status">
                  <tui-icon icon="@tui.triangle-alert" />
                  <span>{{ 'settings.center.waTemplates.unknown' | transloco: { list: unknownText(k) } }}</span>
                </p>
              } @else if (form.controls[control[k]].hasError('required')) {
                <p class="warn" role="status"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'settings.center.waTemplates.empty' | transloco }}</span></p>
              }
            </div>

            <figure class="preview">
              <figcaption><tui-icon icon="@tui.eye" />{{ 'settings.center.waTemplates.preview' | transloco }}</figcaption>
              <div class="bubble" dir="auto" [attr.data-testid]="'wa-preview-' + k">{{ previews()[k] }}</div>
              @if (tooLong()[k]) {
                <p class="warn" role="status" [attr.data-testid]="'wa-too-long-' + k">
                  <tui-icon icon="@tui.triangle-alert" />
                  <span>{{ 'settings.center.waTemplates.tooLong' | transloco: { n: (previews()[k].length | num), max: (messageMax | num) } }}</span>
                </p>
              }
            </figure>
          </section>
        }
      </form>
    </ecms-settings-section>
  `,
  styles: `
    .templates { display: flex; flex-direction: column; gap: var(--ecms-space-6); }
    .tpl { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); grid-template-areas: 'head head' 'chips chips' 'text preview';
      gap: var(--ecms-space-3) var(--ecms-space-5); }
    .tpl + .tpl { padding-block-start: var(--ecms-space-5); border-block-start: 1px solid var(--ecms-border); }
    .tpl-head { grid-area: head; display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-3); }
    h3 { margin: 0; font-size: 15px; font-weight: 600; }
    .chips { grid-area: chips; display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .chips-hint { flex: 1 1 100%; font-size: 12px; color: var(--ecms-text-3); }
    .ph { cursor: pointer; gap: 2px; }
    .ph-ico { font-size: 14px; }
    .field { grid-area: text; }
    tui-textfield { inline-size: 100%; }
    .warn { display: flex; align-items: center; gap: 6px; margin: var(--ecms-space-1) 0 0; color: var(--ecms-warn); font-size: 12px;
      tui-icon { font-size: 16px; } }
    .preview { grid-area: preview; margin: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; }
    figcaption { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: var(--ecms-text-2);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); } }
    .bubble {
      position: relative; padding: var(--ecms-space-3) var(--ecms-space-4); border-radius: var(--ecms-radius-l); border-start-start-radius: 4px;
      background: var(--ecms-ok-bg); color: var(--ecms-text); white-space: pre-line; overflow-wrap: anywhere; line-height: 1.7; font-size: 14px;
      box-shadow: 0 1px 0 var(--ecms-border);
    }
    @media (max-width: 719.98px) {
      .tpl { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'head' 'chips' 'text' 'preview'; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WhatsappSection extends CenterSectionBase<WhatsappForm> {
  protected readonly kinds = REMINDER_KINDS;
  protected readonly placeholders = REMINDER_PLACEHOLDERS;
  protected readonly control = CONTROL;
  protected readonly max = TEMPLATE_MAX;
  protected readonly messageMax = REMINDER_MESSAGE_MAX;
  private readonly injector = inject(Injector);
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);

  private readonly values = toSignal(this.form.valueChanges.pipe(startWith(null), map(() => this.form.getRawValue())), { requireSync: true });
  private readonly centerName = computed(() => this.store.settings()?.nameAr ?? '');

  readonly previews = computed(() => {
    const v = this.values();
    const out = {} as Record<ReminderKind, string>;
    for (const k of REMINDER_KINDS) out[k] = renderTemplate(reminderTemplate(k, v[CONTROL[k]]), sampleReminderVars(k, this.centerName()));
    return out;
  });
  /** the text filled with the sample data is over REMINDER_MESSAGE_MAX: real messages would be refused (never cut) */
  readonly tooLong = computed(() => {
    const p = this.previews();
    return { absence: reminderTooLong(p.absence), due: reminderTooLong(p.due) };
  });
  readonly unknown = computed(() => {
    const v = this.values();
    return { absence: unknownPlaceholders('absence', v.waAbsenceTemplate), due: unknownPlaceholders('due', v.waDueTemplate) };
  });
  readonly isDefault = computed(() => {
    const v = this.values();
    return { absence: templatePatch('absence', v.waAbsenceTemplate) === null, due: templatePatch('due', v.waDueTemplate) === null };
  });

  protected fromSettings(s: CenterSettings) {
    return { waAbsenceTemplate: reminderTemplate('absence', s.waAbsenceTemplate), waDueTemplate: reminderTemplate('due', s.waDueTemplate) };
  }

  protected toPatch(v: ReturnType<WhatsappForm['getRawValue']>): Partial<CenterSettings> {
    return { waAbsenceTemplate: templatePatch('absence', v.waAbsenceTemplate), waDueTemplate: templatePatch('due', v.waDueTemplate) };
  }

  protected unknownText(kind: ReminderKind): string {
    return this.unknown()[kind].map((k) => `{${k}}`).join('، ');
  }

  /** Insert `{key}` at the textarea's cursor (or over its selection) and put the cursor after it. */
  insert(kind: ReminderKind, key: string, el: HTMLTextAreaElement) {
    const ctrl = this.form.controls[CONTROL[kind]];
    const next = insertToken(ctrl.value, el.selectionStart ?? ctrl.value.length, el.selectionEnd ?? ctrl.value.length, `{${key}}`);
    ctrl.setValue(next.value);
    ctrl.markAsDirty();
    const caret = next.caret;
    afterNextRender(() => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(caret, caret);
    }, { injector: this.injector });
  }

  reset(kind: ReminderKind) {
    const ctrl = this.form.controls[CONTROL[kind]];
    ctrl.setValue(DEFAULT_REMINDER_TEMPLATES[kind]);
    ctrl.markAsDirty();
  }
}
