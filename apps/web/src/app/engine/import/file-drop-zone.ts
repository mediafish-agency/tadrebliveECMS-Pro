import { ChangeDetectionStrategy, Component, DestroyRef, booleanAttribute, effect, inject, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TuiIcon } from '@taiga-ui/core';
import { TuiFiles, type TuiFileLike } from '@taiga-ui/kit';

/**
 * Drag-and-drop / click-to-browse zone for one file (Taiga `tuiInputFiles`). Projected content is the caption.
 * Emits every picked/dropped file; type and size checks are the caller's job.
 */
@Component({
  selector: 'ecms-file-drop-zone',
  imports: [ReactiveFormsModule, TuiFiles, TuiIcon],
  template: `
    <label tuiInputFiles class="zone" [class.busy]="busy()">
      <input tuiInputFiles [accept]="accept()" [maxFileSize]="maxFileSize" [formControl]="ctrl" [attr.data-testid]="testid()" />
      <ng-template>
        <span class="badge" aria-hidden="true"><tui-icon [icon]="busy() ? '@font.hourglass_top' : '@font.upload_file'" /></span>
      </ng-template>
      <span class="caption"><ng-content /></span>
    </label>
  `,
  styles: `
    :host { display: block; }
    .zone { min-block-size: 200px; gap: var(--ecms-space-3); padding: var(--ecms-space-6) var(--ecms-space-5); }
    /* rest state is neutral; Taiga turns the border red on hover / drag-over (the signal) */
    .zone input { border-color: var(--ecms-border-strong); border-width: 1.5px; border-radius: var(--ecms-radius-l); }
    .zone._dragged .badge, .zone:hover .badge { background: var(--ecms-signal-soft); color: var(--ecms-signal); }
    .zone.busy { cursor: progress; }
    .zone.busy input { cursor: progress; }
    .badge {
      order: -1; display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: var(--ecms-radius-l);
      background: var(--ecms-ink-soft); color: var(--ecms-text);
      transition: background var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease);
    }
    .badge tui-icon { font-size: 42px; }
    .caption { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-1); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileDropZone {
  readonly accept = input('');
  readonly busy = input(false, { transform: booleanAttribute });
  readonly testid = input<string | null>(null);
  readonly file = output<File>();

  /** size limits are checked (and explained) by the caller */
  protected readonly maxFileSize = Number.MAX_SAFE_INTEGER;
  protected readonly ctrl = new FormControl<TuiFileLike | null>(null);

  constructor() {
    this.ctrl.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((f) => {
      if (!(f instanceof File)) return;
      this.file.emit(f);
      // one-shot: picking the same file again must emit again
      this.ctrl.setValue(null, { emitEvent: false });
    });
    effect(() => (this.busy() ? this.ctrl.disable({ emitEvent: false }) : this.ctrl.enable({ emitEvent: false })));
  }
}
