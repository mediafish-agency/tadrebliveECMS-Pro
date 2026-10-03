import type { L } from '@ecms/shared';

/** Center brand palettes (compiled as `html.brand-<key>` in styles/_theme.scss). `nile` is the default theme. */
export interface BrandOption {
  key: string;
  label: L;
  /** swatch color for pickers */
  swatch: string;
}

export const BRANDS: readonly BrandOption[] = [
  { key: 'nile', label: { ar: 'أزرق النيل', en: 'Nile blue' }, swatch: '#1B4F8A' },
  { key: 'azure', label: { ar: 'سماوي', en: 'Azure' }, swatch: '#005cbb' },
  { key: 'teal', label: { ar: 'فيروزي', en: 'Teal' }, swatch: '#006a6a' },
  { key: 'green', label: { ar: 'أخضر', en: 'Green' }, swatch: '#0a6e0a' },
  { key: 'violet', label: { ar: 'بنفسجي', en: 'Violet' }, swatch: '#7d00fa' },
  { key: 'rose', label: { ar: 'وردي', en: 'Rose' }, swatch: '#ba005c' },
] as const;

export const DEFAULT_BRAND = 'nile';

export function brandKey(value: string | null | undefined): string {
  return BRANDS.some((b) => b.key === value) ? (value as string) : DEFAULT_BRAND;
}
