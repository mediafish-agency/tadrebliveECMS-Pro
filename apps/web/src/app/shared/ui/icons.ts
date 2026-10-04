/**
 * Icons are Lucide line icons, Taiga UI's own `@tui.*` set (SVG masks served from /assets/taiga-ui/icons, copied by
 * scripts/sync-taiga-icons.mjs; see docs/DESIGN.md §6):
 *   <tui-icon [icon]="symbolIcon('graduation-cap')" />   ·   <button tuiButton [iconStart]="symbolIcon(name)">
 * Registry/meta/menu icon names are bare Lucide names ('graduation-cap'); this helper adds the `@tui.` prefix.
 */
export function symbolIcon(name: string | null | undefined, fallback = 'circle'): string {
  const n = (name || fallback).trim();
  return n.startsWith('@') ? n : `@tui.${n}`;
}
