import { tuiCardOptionsProvider } from '@taiga-ui/layout';

/**
 * The app's card recipe (docs/DESIGN.md §4): with this provider a bare `tuiCardLarge` is a compact floating card
 * (16px radius, 20px padding, the elevation ring). Lazy pages that use cards provide it themselves; it is not in
 * provideEcmsTaiga() because that would pull Taiga's card module into the initial bundle (+3.5 kB transferred).
 */
export const ECMS_CARD_OPTIONS = tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' });
