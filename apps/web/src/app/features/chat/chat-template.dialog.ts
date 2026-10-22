import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { CHAT_TID, type ChatTemplateOption, type WaTemplateKind } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { fillTemplate, pickable, templateStudents } from '@ecms/client/chat/chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

/** What the picker answers: the template, the student it is about, the text as it will read (the optimistic bubble). */
export interface ChatTemplateChoice {
  kind: WaTemplateKind;
  studentId: number;
  preview: string;
}

/**
 * OWNER: W2. «اختيار قالب» — the reply window is closed, so only a template Meta approved may go (GET CHAT_PATHS.templates:
 * today `contact`). The template, the student it is about (one of the conversation's matches; the server fills
 * {{center}} and {{student}}), the message as it will read, «إرسال». A number no student holds gets no template.
 */
@Component({
  selector: 'ecms-chat-template-dialog',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader],
  providers: [CHAT_SCOPE],
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.templatePicker + '-dialog'">
      <p class="intro">{{ 'chat.templates.intro' | transloco }}</p>
      @switch (store.templatesState()) {
        @case ('loading') { <p class="state"><tui-loader size="s" />{{ 'chat.templates.loading' | transloco }}</p> }
        @case ('failed') {
          <div class="notice bad" role="alert">
            <tui-icon icon="@tui.cloud-off" /><span class="grow">{{ 'chat.templates.loadError' | transloco }}</span>
            <button tuiButton type="button" appearance="secondary" size="xs" (click)="store.ensureTemplates()">{{ 'common.retry' | transloco }}</button>
          </div>
        }
        @default {
          @if (!options().length) {
            <div class="notice warn" role="status"><tui-icon icon="@tui.file-x" />
              <span><strong>{{ 'chat.templates.none' | transloco }}</strong><br />{{ 'chat.templates.noneHint' | transloco }}</span>
            </div>
          } @else if (!students().length) {
            <div class="notice warn" role="status"><tui-icon icon="@tui.user-round-x" /><span>{{ 'chat.templates.noStudent' | transloco }}</span></div>
          } @else {
            <fieldset class="group">
              <legend>{{ 'chat.templates.template' | transloco }}</legend>
              @for (t of options(); track t.kind) {
                <button type="button" role="radio" class="opt" [class.on]="t.kind === kind()" [attr.aria-checked]="t.kind === kind()" (click)="kind.set(t.kind)"
                        [attr.data-testid]="TID.template(t.kind)">
                  <tui-icon [icon]="t.kind === kind() ? '@tui.circle-dot' : '@tui.circle'" aria-hidden="true" />
                  <span>{{ ('chat.templates.kind.' + t.kind) | transloco }}</span>
                </button>
              }
            </fieldset>
            <fieldset class="group">
              <legend>{{ 'chat.templates.student' | transloco }}</legend>
              @if (students().length > 1) { <p class="hint">{{ 'chat.templates.studentHint' | transloco }}</p> }
              @for (s of students(); track s.studentId) {
                <button type="button" role="radio" class="opt" [class.on]="s.studentId === studentId()" [attr.aria-checked]="s.studentId === studentId()"
                        (click)="studentId.set(s.studentId)" [attr.data-testid]="TID2.templateStudent(s.studentId)">
                  <tui-icon [icon]="s.studentId === studentId() ? '@tui.circle-dot' : '@tui.circle'" aria-hidden="true" />
                  <bdi>{{ s.name }}</bdi>
                  <span class="sub">{{ ('chat.via.' + s.via) | transloco }}@if (s.archived) { · {{ 'chat.templates.archived' | transloco }} }</span>
                </button>
              }
            </fieldset>
            <section class="preview">
              <h3>{{ 'chat.templates.preview' | transloco }}</h3>
              <p dir="rtl" lang="ar">{{ preview() }}</p>
            </section>
          }
        }
      }
    </div>
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'chat.templates.cancel' | transloco }}</button>
      <button tuiButton type="button" appearance="accent" iconStart="@tui.send-horizontal" class="send-btn" [disabled]="!ready()" (click)="send()" [attr.data-testid]="TID2.templateSend">
        {{ 'chat.templates.send' | transloco }}
      </button>
    </div>
  `,
  styles: `
    .send-btn::before { transform: scaleX(var(--tui-inline, 1)); }
    .intro { margin: 0; color: var(--ecms-text-2); }
    .state { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--ecms-text-2); }
    .grow { flex: 1; align-self: center; }
    .group { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; border: 0; min-inline-size: 0; }
    legend { font: var(--ecms-font-label); margin-block-end: 4px; padding: 0; }
    .hint { margin: 0 0 4px; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .opt {
      display: flex; align-items: center; gap: 8px; inline-size: 100%; min-block-size: 44px; padding: 8px 12px; box-sizing: border-box;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: var(--ecms-text);
      text-align: start; font: var(--ecms-font-body); cursor: pointer;
      tui-icon { font-size: 18px; color: var(--ecms-text-2); flex: none; }
      &.on { border-color: var(--ecms-ink); background: var(--ecms-ink-soft); tui-icon { color: var(--ecms-text); } }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
      .sub { margin-inline-start: auto; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    }
    .preview { padding: 12px 14px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .preview h3 { margin: 0 0 6px; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .preview p { margin: 0; white-space: pre-wrap; text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatTemplateDialog {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly ctx = dialogContext<undefined, ChatTemplateChoice>();
  protected readonly store = inject(ChatStore);

  protected readonly options = computed<ChatTemplateOption[]>(() => pickable(this.store.templates()));
  protected readonly students = computed(() => templateStudents(this.store.conversation()?.matches ?? []));
  /** the first template / the first (active) student until another is chosen */
  protected readonly kind = linkedSignal<ChatTemplateOption['kind'] | null>(() => this.options()[0]?.kind ?? null);
  protected readonly studentId = linkedSignal<number | null>(() => this.students()[0]?.studentId ?? null);

  protected readonly template = computed(() => this.options().find((t) => t.kind === this.kind()) ?? null);
  protected readonly preview = computed(() => {
    const t = this.template();
    const s = this.students().find((x) => x.studentId === this.studentId());
    return t ? fillTemplate(t.body, { center: this.store.centerName(), student: s?.name }) : '';
  });
  protected readonly ready = computed(() => !!this.template() && this.studentId() !== null && this.store.templatesState() === 'ready');

  constructor() {
    void this.store.ensureTemplates();
  }

  protected send(): void {
    const t = this.template();
    const id = this.studentId();
    if (!t || id === null) return;
    this.ctx.close({ kind: t.kind, studentId: id, preview: this.preview() });
  }
}
