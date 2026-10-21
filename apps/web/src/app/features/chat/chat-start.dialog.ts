import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, linkedSignal, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CHAT_TID, type ChatConversationDto } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { ChatApi, type ChatStudentHit } from '@ecms/client/chat/chat-api';
import { CHAT_PIPES } from './chat-format';
import { fillTemplate, searchParam, studentNumbers } from '@ecms/client/chat/chat.model';
import { CHAT_SCOPE, CHAT_TID_W2 } from './chat.scope';
import { ChatStore } from './chat.store';

/**
 * OWNER: W2. «محادثة جديدة» (chat:reply): find a student (name, code or number), choose one of THEIR numbers (the
 * guardian's first — the number reminders use), read the `contact` template as it will go, «بدء المحادثة» → POST
 * CHAT_PATHS.start; the dialog closes with the conversation (the page opens it). Never an arbitrary number: the API
 * answers 422 wa_no_number for one that is not the student's. Without an approved `contact` template nothing starts.
 */
@Component({
  selector: 'ecms-chat-start-dialog',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, ...CHAT_PIPES],
  providers: [CHAT_SCOPE],
  template: `
    <div class="dialog-form">
      <p class="intro">{{ 'chat.start.intro' | transloco }}</p>
      @if (picked(); as s) {
        <div class="picked">
          <span class="who"><bdi class="name">{{ s.nameAr }}</bdi>@if (s.code) { <bdi class="code" dir="ltr">{{ s.code }}</bdi> }</span>
          <button tuiButton type="button" appearance="flat" size="xs" (click)="change()">{{ 'chat.start.change' | transloco }}</button>
        </div>
        <fieldset class="group" [attr.data-testid]="TID.startPhone">
          <legend>{{ 'chat.start.number' | transloco }}</legend>
          @for (n of numbers(); track n.phone) {
            <button type="button" role="radio" class="opt" [class.on]="n.phone === phone()" [attr.aria-checked]="n.phone === phone()" (click)="phone.set(n.phone)"
                    [attr.data-phone]="n.phone">
              <tui-icon [icon]="n.phone === phone() ? '@tui.circle-dot' : '@tui.circle'" aria-hidden="true" />
              <span>{{ ('chat.viaLong.' + n.via) | transloco }}</span>
              <bdi class="num" dir="ltr">{{ n.phone | chatPhone }}</bdi>
            </button>
          } @empty {
            <p class="notice warn" role="status"><tui-icon icon="@tui.phone-off" />{{ 'chat.start.noNumber' | transloco }}</p>
          }
        </fieldset>
        @if (contact(); as t) {
          <section class="preview">
            <h3>{{ 'chat.start.preview' | transloco }}</h3>
            <p dir="rtl" lang="ar">{{ preview() }}</p>
          </section>
        } @else if (store.templatesState() === 'ready') {
          <p class="notice warn" role="status"><tui-icon icon="@tui.file-x" />{{ 'chat.start.notApproved' | transloco }}</p>
        }
      } @else {
        <tui-textfield iconStart="@tui.search">
          <label tuiLabel>{{ 'chat.start.student' | transloco }}</label>
          <input tuiInput type="search" autocomplete="off" [value]="q()" (input)="onQuery($event)" [placeholder]="'chat.start.searchPlaceholder' | transloco"
                 [attr.data-testid]="TID2.startSearch" />
        </tui-textfield>
        @switch (state()) {
          @case ('loading') { <p class="state"><tui-loader size="xs" />{{ 'chat.start.searching' | transloco }}</p> }
          @case ('failed') { <p class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" />{{ 'chat.start.loadError' | transloco }}</p> }
          @case ('ready') {
            <ul class="hits" role="listbox" [attr.aria-label]="'chat.start.student' | transloco">
              @for (h of hits(); track h.id) {
                <li role="option" [attr.aria-selected]="false">
                  <button type="button" class="opt" (click)="pick(h)" [attr.data-testid]="TID2.startStudent(h.id)">
                    <tui-icon icon="@tui.graduation-cap" aria-hidden="true" />
                    <bdi class="name">{{ h.nameAr }}</bdi>
                    @if (h.code) { <bdi class="code" dir="ltr">{{ h.code }}</bdi> }
                  </button>
                </li>
              } @empty {
                <li class="state">{{ 'chat.start.noResults' | transloco }}</li>
              }
            </ul>
          }
        }
      }
    </div>
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'chat.start.cancel' | transloco }}</button>
      <button tuiButton type="button" appearance="accent" iconStart="@tui.send-horizontal" class="send-btn" [disabled]="!ready()" [loading]="store.busy() === 'start'"
              (click)="send()" [attr.data-testid]="TID2.startSend">{{ 'chat.start.send' | transloco }}</button>
    </div>
  `,
  styles: `
    .send-btn::before { transform: scaleX(var(--tui-inline, 1)); }
    .intro { margin: 0; color: var(--ecms-text-2); }
    .state { display: flex; align-items: center; gap: 8px; margin: 0; padding: 8px 4px; color: var(--ecms-text-2); list-style: none; }
    .hits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; max-block-size: 320px; overflow-y: auto; }
    .picked { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .who { flex: 1; display: flex; align-items: baseline; gap: 8px; min-inline-size: 0; }
    .name { font-weight: 600; }
    .code { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .group { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; border: 0; min-inline-size: 0; }
    legend { font: var(--ecms-font-label); margin-block-end: 4px; padding: 0; }
    .opt {
      display: flex; align-items: center; gap: 8px; inline-size: 100%; min-block-size: 44px; padding: 8px 12px; box-sizing: border-box;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: var(--ecms-text);
      text-align: start; font: var(--ecms-font-body); cursor: pointer;
      tui-icon { font-size: 18px; color: var(--ecms-text-2); flex: none; }
      &:hover { background: var(--ecms-surface-2); }
      &.on { border-color: var(--ecms-ink); background: var(--ecms-ink-soft); tui-icon { color: var(--ecms-text); } }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
      .num { margin-inline-start: auto; font-variant-numeric: tabular-nums; }
    }
    .preview { padding: 12px 14px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .preview h3 { margin: 0 0 6px; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .preview p { margin: 0; white-space: pre-wrap; text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatStartDialog {
  protected readonly TID = CHAT_TID;
  protected readonly TID2 = CHAT_TID_W2;
  protected readonly ctx = dialogContext<{ studentId: number | null }, ChatConversationDto>();
  protected readonly store = inject(ChatStore);
  private readonly api = inject(ChatApi);

  protected readonly q = signal('');
  protected readonly hits = signal<ChatStudentHit[]>([]);
  protected readonly state = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  protected readonly picked = signal<ChatStudentHit | null>(null);
  protected readonly numbers = computed(() => (this.picked() ? studentNumbers(this.picked()!) : []));
  protected readonly phone = linkedSignal<string | null>(() => this.numbers()[0]?.phone ?? null);
  protected readonly contact = computed(() => this.store.templates()?.find((t) => t.kind === 'contact') ?? null);
  protected readonly preview = computed(() => {
    const t = this.contact();
    return t ? fillTemplate(t.body, { center: this.store.centerName(), student: this.picked()?.nameAr }) : '';
  });
  protected readonly ready = computed(() => !!this.picked() && !!this.phone() && !!this.contact() && this.store.busy() === null);

  private timer: ReturnType<typeof setTimeout> | null = null;
  private gen = 0;

  constructor() {
    void this.store.ensureTemplates();
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
    const id = this.ctx.data?.studentId;
    if (id) {
      firstValueFrom(this.api.student(id)).then((s) => this.picked.set(s)).catch(() => this.state.set('failed'));
    }
  }

  protected onQuery(e: Event): void {
    this.q.set((e.target as HTMLInputElement).value);
    if (this.timer) clearTimeout(this.timer);
    const q = searchParam(this.q());
    if (!q) {
      this.gen++;
      this.state.set('idle');
      this.hits.set([]);
      return;
    }
    this.timer = setTimeout(() => void this.search(q), 250);
  }

  private async search(q: string): Promise<void> {
    const gen = ++this.gen;
    this.state.set('loading');
    try {
      const r = await firstValueFrom(this.api.students(q));
      if (gen !== this.gen) return;
      this.hits.set(r.records);
      this.state.set('ready');
    } catch {
      if (gen === this.gen) this.state.set('failed');
    }
  }

  protected pick(h: ChatStudentHit): void {
    this.picked.set(h);
  }

  protected change(): void {
    this.picked.set(null);
  }

  protected async send(): Promise<void> {
    const s = this.picked();
    if (!s || !this.ready()) return;
    this.ctx.busy(true);
    const c = await this.store.start(s.id, this.phone());
    this.ctx.busy(false);
    if (c) this.ctx.close(c);
  }
}
