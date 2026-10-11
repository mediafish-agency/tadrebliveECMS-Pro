import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, input, signal, type Type } from '@angular/core';
import { TuiLoader } from '@taiga-ui/core';
import type { FormExtension } from './form-extensions';

/**
 * Draws one form extension (form-extensions.ts): loads its lazy panel and renders it with the record's id as the
 * `recordId` input. A panel that fails to load shows nothing (the record page is never broken by an extension).
 */
@Component({
  selector: 'ecms-form-extension',
  imports: [NgComponentOutlet, TuiLoader],
  template: `
    @if (component(); as c) {
      <ng-container *ngComponentOutlet="c; inputs: { recordId: recordId() }" />
    } @else if (!failed()) {
      <tui-loader size="m" class="loading" />
    }
  `,
  styles: ':host { display: block; } .loading { padding-block: 24px; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FormExtensionOutlet {
  readonly extension = input.required<FormExtension>();
  readonly recordId = input.required<number>();
  protected readonly component = signal<Type<unknown> | null>(null);
  protected readonly failed = signal(false);

  constructor() {
    effect(() => {
      const ext = this.extension();
      this.component.set(null);
      this.failed.set(false);
      // a later extension wins: an earlier load that resolves afterwards is dropped
      ext.load().then((c) => this.extension() === ext && this.component.set(c), () => this.extension() === ext && this.failed.set(true));
    });
  }
}
