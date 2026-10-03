import { Injectable, Injector, inject, type Type } from '@angular/core';
import { TuiDialogService, type TuiDialogContext } from '@taiga-ui/core';
import { PolymorpheusComponent, injectContext } from '@taiga-ui/polymorpheus';
import { firstValueFrom } from 'rxjs';

export type DialogSize = 's' | 'm' | 'l' | 'fullscreen' | 'page' | 'auto';

export interface DialogOpenOptions<D> {
  data?: D;
  /** dialog title (already translated) */
  label?: string;
  size?: DialogSize;
  /** Esc / overlay click closes (default true). Set false while a request is in flight. */
  dismissible?: boolean;
  /** show the × button (default true) */
  closable?: boolean;
  /** injector for component-scoped providers (default: the caller's root injector) */
  injector?: Injector;
}

/**
 * App-wide dialog API on Taiga UI (replaces MatDialog).
 *   const result = await dialogs.open<Result, Data>(MyDialog, { data, label: i18n.t('…'), size: 'm' });
 * Resolves with the value passed to `ctx.close(value)`, or null when dismissed.
 */
@Injectable({ providedIn: 'root' })
export class EcmsDialogs {
  private readonly tui = inject(TuiDialogService);
  private readonly injector = inject(Injector);

  open<R = unknown, D = unknown>(component: Type<unknown>, opts: DialogOpenOptions<D> = {}): Promise<R | null> {
    const content = new PolymorpheusComponent(component, opts.injector ?? this.injector);
    const size = opts.size === 'auto' ? null : (opts.size ?? 'm');
    return firstValueFrom(
      this.tui.open<R>(content, {
        data: opts.data as never,
        label: opts.label ?? '',
        size: size as never,
        dismissible: opts.dismissible ?? true,
        closable: opts.closable ?? true,
      }),
      { defaultValue: null },
    );
  }
}

/** Inside a dialog component: `readonly ctx = dialogContext<Data, Result>();` → ctx.data, ctx.close(r), ctx.dismiss() */
export function dialogContext<D = undefined, R = void>() {
  const ctx = injectContext<TuiDialogContext<R, D>>();
  return {
    get data(): D { return ctx.data as D; },
    close: (result: R) => ctx.completeWith(result),
    dismiss: () => ctx.$implicit.complete(),
    raw: ctx,
  };
}
