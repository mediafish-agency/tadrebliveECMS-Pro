import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { SearchRequest } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';

/** Snapshot of the list a record was opened from — feeds the form's record pager («3 / 230»). */
export interface RecordNavState {
  model: string;
  /** ids of the loaded page */
  ids: number[];
  /** offset of ids[0] in the whole result */
  offset: number;
  total: number;
  /** the list request (domain/search/order/active) used to fetch neighbouring pages */
  request: SearchRequest;
}

@Injectable({ providedIn: 'root' })
export class RecordNav {
  private api = inject(ModelApi);
  readonly state = signal<RecordNavState | null>(null);

  set(state: RecordNavState): void {
    this.state.set(state);
  }

  /** Position of `id` (1-based) and total, or null when the record was not opened from a list. */
  position(model: string, id: number | null): { index: number; total: number } | null {
    const s = this.state();
    if (!s || s.model !== model || id === null) return null;
    const i = s.ids.indexOf(id);
    return i < 0 ? null : { index: s.offset + i + 1, total: s.total };
  }

  /** Id of the neighbour record (loads the adjacent page when crossing a page boundary). Wraps around. */
  async neighbour(model: string, id: number, step: 1 | -1): Promise<number | null> {
    const s = this.state();
    if (!s || s.model !== model || s.total < 2) return null;
    const i = s.ids.indexOf(id);
    if (i < 0) return null;
    const j = i + step;
    if (j >= 0 && j < s.ids.length) return s.ids[j]!;
    // everything is loaded (small lists, grouped lists): wrap locally
    if (s.ids.length >= s.total) return s.ids[(j + s.ids.length) % s.ids.length]!;
    const pageSize = Math.max(s.ids.length, s.request.limit ?? 80);
    const absolute = (s.offset + j + s.total) % s.total;
    const offset = Math.floor(absolute / pageSize) * pageSize;
    const res = await firstValueFrom(this.api.search(model, { ...s.request, offset, limit: pageSize, fields: ['id'] }));
    const ids = res.records.map((r) => r.id);
    if (!ids.length) return null;
    this.state.set({ ...s, ids, offset, total: res.total });
    return ids[Math.min(absolute - offset, ids.length - 1)] ?? null;
  }
}
