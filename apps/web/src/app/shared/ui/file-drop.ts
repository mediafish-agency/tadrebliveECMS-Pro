import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/**
 * Drag & drop (or click/Enter) file picker.
 *   <ecms-file-drop accept=".xlsx,.csv" [maxSizeMb]="5" [testId]="TID.import.file" (file)="upload($event)" />
 * testId goes on the hidden <input type=file> (Playwright setInputFiles); the visible zone gets `<testId>-zone`.
 */
@Component({
  selector: 'ecms-file-drop',
  imports: [TuiIcon, TranslocoPipe],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .zone { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-2); text-align: center; cursor: pointer;
      padding-block: var(--ecms-space-6); padding-inline: var(--ecms-space-4); border-radius: var(--ecms-radius-l);
      border: 1.5px dashed var(--ecms-border-strong); background: var(--ecms-surface); color: var(--ecms-text-2);
      transition: border-color var(--ecms-dur) var(--ecms-ease), background var(--ecms-dur) var(--ecms-ease); }
    .zone:hover, .zone:focus-visible { border-color: var(--ecms-ink); background: var(--ecms-surface-2); outline: none; }
    .zone.over { border-color: var(--ecms-signal); background: var(--ecms-signal-soft); color: var(--ecms-signal-ink); }
    .zone.disabled { opacity: .6; pointer-events: none; }
    .badge { display: grid; place-items: center; inline-size: 52px; block-size: 52px; border-radius: 16px;
      background: var(--ecms-surface-2); color: var(--ecms-text); margin-block-end: var(--ecms-space-1); }
    .badge tui-icon { font-size: 22px; }
    .zone.over .badge { background: var(--ecms-surface); color: var(--ecms-signal); }
    strong { color: var(--ecms-text); font: var(--tui-typography-ui-l); font-weight: 500; }
    .file { display: inline-flex; align-items: center; gap: 6px; margin-block-start: var(--ecms-space-1); padding-block: 4px; padding-inline: 10px;
      border-radius: var(--ecms-radius-pill); background: var(--ecms-surface-2); color: var(--ecms-text); direction: ltr; unicode-bidi: isolate; }
    .file tui-icon { font-size: 18px; }
    .err { color: var(--ecms-bad); }
    input { display: none; }
  `,
  template: `
    <!-- named by its content (the title, then the accepted files and the size): the visible words are the name -->
    <div class="zone" role="button" tabindex="0" [class.over]="over()" [class.disabled]="disabled()" [attr.data-testid]="testId() ? testId() + '-zone' : null"
      (click)="browse()" (keydown.enter)="browse()" (keydown.space)="$event.preventDefault(); browse()"
      (dragover)="onDragOver($event)" (dragleave)="over.set(false)" (drop)="onDrop($event)">
      <span class="badge" aria-hidden="true"><tui-icon icon="@tui.file-up" /></span>
      <strong>{{ label() || ('engine.fileDrop.title' | transloco) }}</strong>
      <span>{{ hint() || ('engine.fileDrop.hint' | transloco: { accept: acceptText(), size: maxSizeMb() }) }}</span>
      @if (picked(); as f) { <span class="file"><tui-icon icon="@tui.file-text" aria-hidden="true" />{{ f }}</span> }
      @if (error()) { <span class="err" role="alert">{{ error() }}</span> }
      <input #picker type="file" [accept]="accept()" [attr.data-testid]="testId()" (change)="onPick($event)" />
    </div>
  `,
})
export class FileDrop {
  readonly accept = input('');
  readonly maxSizeMb = input(5);
  readonly label = input('');
  readonly hint = input('');
  readonly disabled = input(false);
  readonly testId = input<string | null>(null);
  readonly file = output<File>();

  private i18n = inject(I18nService);
  protected readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');
  protected readonly over = signal(false);
  protected readonly picked = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly acceptText = computed(() => this.accept().split(',').map((s) => s.trim().replace(/^\./, '')).filter(Boolean).join(' / ') || '*');

  protected browse(): void {
    if (!this.disabled()) this.picker().nativeElement.click();
  }

  protected onDragOver(e: DragEvent): void {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    this.over.set(true);
  }

  protected onDrop(e: DragEvent): void {
    e.preventDefault();
    this.over.set(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) this.take(f);
  }

  protected onPick(e: Event): void {
    const el = e.target as HTMLInputElement;
    const f = el.files?.[0];
    if (f) this.take(f);
    el.value = '';
  }

  private take(f: File): void {
    const exts = this.accept().split(',').map((s) => s.trim().toLowerCase()).filter((s) => s.startsWith('.'));
    if (exts.length && !exts.some((x) => f.name.toLowerCase().endsWith(x))) {
      this.error.set(this.i18n.t('engine.fileDrop.badType', { accept: this.acceptText() }));
      return;
    }
    if (f.size > this.maxSizeMb() * 1024 * 1024) {
      this.error.set(this.i18n.t('engine.fileDrop.tooBig', { size: this.maxSizeMb() }));
      return;
    }
    this.error.set(null);
    this.picked.set(f.name);
    this.file.emit(f);
  }
}
