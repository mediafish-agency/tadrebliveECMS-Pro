import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Domain, M2O } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import type { Facet } from '../domain/facets';

/** saved-filter record as returned by the generic API. */
export interface SavedFilter {
  id: number;
  model: string;
  name: string;
  userId: M2O | null;
  facets: unknown;
  domain: Domain | null;
  groupBy: string[] | null;
  orderBy: string | null;
  columns: string[] | null;
  isDefault: boolean | null;
}

export interface SaveFavoriteInput {
  model: string;
  name: string;
  facets: Facet[];
  domain: Domain | null;
  groupBy: string[];
  orderBy: string | null;
  isDefault: boolean;
  shared: boolean;
}

const MODEL = 'saved-filter';

/** Favorites («المفضلة») = saved-filter records; own ones (userId = me) and center-wide ones (userId null). */
@Injectable({ providedIn: 'root' })
export class FavoritesApi {
  private api = inject(ModelApi);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);

  /** saved-filter is a center (tenant) model: the platform console has no favorites. */
  canRead(): boolean {
    return !this.ctx.isPlatform() && this.auth.can(`${MODEL}:read`);
  }
  canShare(): boolean {
    return !this.ctx.isPlatform() && this.auth.can(`${MODEL}:create`);
  }
  /** Favorites can be listed or saved by the current user (own favorites need read, center-wide ones create). */
  available(): boolean {
    return this.canRead() || this.canShare();
  }
  isMine(f: SavedFilter): boolean {
    return !!f.userId && f.userId.id === this.auth.user()?.id;
  }
  canDelete(f: SavedFilter): boolean {
    return this.isMine(f) || (!f.userId && this.auth.can(`${MODEL}:delete`));
  }

  async list(model: string): Promise<SavedFilter[]> {
    if (!this.canRead()) return [];
    const res = await firstValueFrom(
      this.api.search<Omit<SavedFilter, 'id'>>(MODEL, {
        // the registry's default order (name asc); `name` is not a client-sortable field
        domain: ['model', '=', model],
        limit: 200,
        fields: ['model', 'name', 'userId', 'facets', 'domain', 'groupBy', 'orderBy', 'columns', 'isDefault'],
      }),
    );
    return res.records as SavedFilter[];
  }

  /** The favorite that should open by default: mine first, then a shared one. */
  pickDefault(list: readonly SavedFilter[]): SavedFilter | null {
    return list.find((f) => f.isDefault && this.isMine(f)) ?? list.find((f) => f.isDefault && !f.userId) ?? null;
  }

  async save(input: SaveFavoriteInput, existing: readonly SavedFilter[]): Promise<SavedFilter> {
    const me = this.auth.user()?.id ?? null;
    if (input.isDefault) {
      // only one personal default per screen
      const previous = existing.filter((f) => f.isDefault && this.isMine(f));
      await Promise.all(previous.map((f) => firstValueFrom(this.api.update(MODEL, f.id, { isDefault: false })).catch(() => null)));
    }
    const created = await firstValueFrom(
      this.api.create(MODEL, {
        model: input.model,
        name: input.name.trim(),
        userId: input.shared ? null : me,
        facets: input.facets,
        domain: input.domain,
        groupBy: input.groupBy,
        orderBy: input.orderBy,
        isDefault: input.isDefault,
      }),
    );
    return created as unknown as SavedFilter;
  }

  async remove(f: SavedFilter): Promise<void> {
    await firstValueFrom(this.api.remove(MODEL, f.id));
  }
}
