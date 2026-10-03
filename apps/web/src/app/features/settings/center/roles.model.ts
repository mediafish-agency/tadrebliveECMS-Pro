import type { L } from '@ecms/shared';

/** A role row as returned by ModelApi.search('role'). */
export interface RoleRow {
  id: number;
  key: string;
  nameAr: string;
  nameEn: string | null;
  permissions: string[];
  isSystem: boolean;
}

export const ROLE_FIELDS = ['key', 'nameAr', 'nameEn', 'permissions', 'isSystem'];

export const roleLabel = (r: Pick<RoleRow, 'nameAr' | 'nameEn'>): L => ({ ar: r.nameAr, en: r.nameEn || r.nameAr });

/** Owner role (`*`) is never editable. */
export const isOwnerRole = (r: Pick<RoleRow, 'key' | 'permissions'>): boolean => r.key === 'owner' || (r.permissions ?? []).includes('*');
