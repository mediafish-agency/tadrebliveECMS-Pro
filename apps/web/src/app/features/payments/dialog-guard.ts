import { defer, of } from 'rxjs';

/**
 * Esc and a click on the backdrop go through `attempt()` instead of closing the dialog on their own. `attempt()`
 * may close the dialog itself with a result (`ctx.close(r)`), or do nothing (e.g. a payment is being sent), so the
 * dialog is never dismissed mid-request and always closes with the value the opener needs.
 *
 * Taiga reads the context's `dismissible` on every dismiss attempt, so swapping it for a stream that always answers
 * `false` hands the decision to the component.
 */
export function routeDismissThrough(ctx: { readonly raw: object }, attempt: () => void): void {
  (ctx.raw as { dismissible?: unknown }).dismissible = defer(() => {
    attempt();
    return of(false);
  });
}
