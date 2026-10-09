import { firstValueFrom } from 'rxjs';
import type { CmsCategoryDto, CmsPostKind, L } from '@ecms/shared';
import type { ModelApi } from '../../../core/api/model-api.service';

export const CATEGORY_MODEL = 'cms-category';
export const POST_MODEL = 'cms-post';

/** A category as the post screens need it (the engine's `cms-category` record). */
export type CategoryRow = Pick<CmsCategoryDto, 'id' | 'kind' | 'slug' | 'name' | 'description' | 'icon' | 'sort' | 'active'>;

/** The categories of a section (help: «الأقسام»), in their order; archived ones only when asked. */
export async function loadCategories(api: ModelApi, kind: CmsPostKind, withArchived = false): Promise<CategoryRow[]> {
  const r = await firstValueFrom(api.search<CategoryRow>(CATEGORY_MODEL, {
    domain: ['kind', '=', kind], order: 'sort asc', limit: 200, fields: ['kind', 'slug', 'name', 'description', 'icon', 'sort', 'active'],
    active: withArchived ? 'all' : 'active',
  }));
  return r.records.map((c) => ({ ...c, name: (c.name ?? { ar: '', en: '' }) as L, description: (c.description ?? { ar: '', en: '' }) as L }));
}

/** The Arabic public path of a post: /blog/<slug>, /help/<category>/<slug> (null: a help article without a category). */
export function postPublicPath(kind: CmsPostKind, slug: string, categorySlug: string | null): string | null {
  if (kind === 'blog') return `/blog/${slug}`;
  return categorySlug ? `/help/${categorySlug}/${slug}` : null;
}
