/**
 * Icons are Material Symbols Rounded rendered through Taiga UI's font-icon mode (see docs/DESIGN.md §6):
 *   <tui-icon [icon]="symbolIcon('graduation-cap')" />   ·   <button tuiButton [iconStart]="symbolIcon(name)">
 * Registry/meta icon names are bare symbol names ('school'); this helper adds the `@font.` prefix.
 */
export function symbolIcon(name: string | null | undefined, fallback = 'circle'): string {
  const n = (name || fallback).trim();
  return n.startsWith('@') ? n : `@tui.${n}`;
}

/**
 * @deprecated Kept for source compatibility with code written for Angular Material's icon registry.
 * Taiga UI resolves `@font.<name>` icons by itself, so there is nothing to register any more.
 */
export function useSymbolIcons(): void {
  /* no-op */
}
