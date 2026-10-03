import { inject } from '@angular/core';
import { MatIconRegistry } from '@angular/material/icon';

/**
 * The app ships the Material Symbols Rounded font (styles.scss). Make <mat-icon>ligature</mat-icon> use it.
 * Idempotent; call from the constructor of components that render icons.
 */
export function useSymbolIcons(): void {
  const registry = inject(MatIconRegistry);
  if (registry.getDefaultFontSetClass()[0] !== 'material-symbols-rounded') registry.setDefaultFontSetClass('material-symbols-rounded');
}
