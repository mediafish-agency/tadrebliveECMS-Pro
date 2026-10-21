import type { Signal } from '@angular/core';
import type { LrnDocMedia } from '@ecms/shared';

/**
 * What the nodes of one rendered document share, provided by `<ecms-lrn-content>` (useExisting): the public variants of
 * the document's images (the DTO's `docMedia`). A separate file so the nodes and the root import it without a cycle.
 */
export abstract class LrnContentHost {
  abstract readonly docMedia: Signal<LrnDocMedia | null>;
}
