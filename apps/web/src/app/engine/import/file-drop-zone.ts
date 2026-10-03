import { ChangeDetectionStrategy, Component, booleanAttribute, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Drag-and-drop / click-to-browse zone for one file. Projected content is the caption. */
@Component({
  selector: 'ecms-file-drop-zone',
  imports: [MatIconModule],
  template: `
    <label class="zone" [class.over]="over()" [class.busy]="busy()"
           (dragenter)="onDrag($event, true)" (dragover)="onDrag($event, true)" (dragleave)="onDrag($event, false)" (drop)="onDrop($event)">
      <input type="file" class="sr-only" [accept]="accept()" [disabled]="busy()" [attr.data-testid]="testid()" (change)="onPick($event)" />
      <mat-icon class="icon">{{ busy() ? 'hourglass_top' : 'upload_file' }}</mat-icon>
      <ng-content />
    </label>
  `,
  styles: `
    :host { display: block; }
    .zone {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; text-align: center;
      min-block-size: 180px; padding: 24px; border-radius: 16px; cursor: pointer;
      border: 2px dashed var(--mat-sys-outline); background: var(--mat-sys-surface); transition: background-color .15s, border-color .15s;
    }
    .zone:hover, .zone.over { border-color: var(--mat-sys-primary); background: color-mix(in srgb, var(--mat-sys-primary) 6%, var(--mat-sys-surface)); }
    .zone:focus-within { outline: 3px solid color-mix(in srgb, var(--mat-sys-primary) 40%, transparent); outline-offset: 2px; }
    .zone.busy { cursor: progress; opacity: .7; }
    .icon { font-size: 44px; inline-size: 44px; block-size: 44px; color: var(--mat-sys-primary); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileDropZone {
  readonly accept = input('');
  readonly busy = input(false, { transform: booleanAttribute });
  readonly testid = input<string | null>(null);
  readonly file = output<File>();
  protected readonly over = signal(false);

  protected onDrag(e: DragEvent, over: boolean) {
    e.preventDefault();
    this.over.set(over && !this.busy());
  }
  protected onDrop(e: DragEvent) {
    e.preventDefault();
    this.over.set(false);
    const f = e.dataTransfer?.files?.[0];
    if (f && !this.busy()) this.file.emit(f);
  }
  protected onPick(e: Event) {
    const el = e.target as HTMLInputElement;
    const f = el.files?.[0];
    if (f) this.file.emit(f);
    el.value = '';
  }
}
