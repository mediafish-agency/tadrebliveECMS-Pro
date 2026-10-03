import { Injectable, signal } from '@angular/core';
import { FormRecord, type AbstractControl } from '@angular/forms';
import type { ModelDef } from '@ecms/shared';

/**
 * OWNER: F2. State of one record form; provided by <ecms-form-shell> / <ecms-form-view>.
 * PUBLIC CONTRACT (used by F3 custom forms via inject(FormStore)):
 */
@Injectable()
export class FormStore {
  readonly meta = signal<ModelDef | null>(null);
  /** null while creating */
  readonly recordId = signal<number | null>(null);
  /** last loaded record from the API (many2one values are {id, display}) */
  readonly record = signal<(Record<string, unknown> & { id: number }) | null>(null);
  readonly form = new FormRecord<AbstractControl>({});
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly dirty = signal(false);

  /** Load (id) or prepare a new record (null) for `model`. */
  async init(_model: string, _id: number | 'new', _defaults?: Record<string, unknown>): Promise<void> {}
  /** Save changed fields; returns the record id (navigates from /new to /:id). */
  async save(): Promise<number | null> { return null; }
  discard(): void {}
  async remove(): Promise<void> {}
  /** Reload the record from the server (e.g. after a custom action). */
  async reload(): Promise<void> {}
}
