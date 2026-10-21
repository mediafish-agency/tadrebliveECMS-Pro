import { provideTranslocoScope } from '@jsverse/transloco';

/** OWNER: L-W2 (Phase 9). The `learning` i18n scope (public/i18n/learning/{ar,en}.json; keys `learning.*`): every staff learning screen. */
export const LEARNING_SCOPE = provideTranslocoScope('learning');

/** The editor pages: `learning` + `cms` (shared/site-editor's BilingualText speaks the cms scope). */
export const LEARNING_EDIT_SCOPES = provideTranslocoScope('learning', 'cms');
