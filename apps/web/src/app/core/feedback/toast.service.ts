import { Injectable, inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import type { ApiError } from '@ecms/shared';
import { I18nService } from '../i18n/i18n.service';

/** Snackbar notifications. error() understands ApiError bodies ({code, message:{ar,en}}). */
@Injectable({ providedIn: 'root' })
export class Toast {
  private snack = inject(MatSnackBar);
  private i18n = inject(I18nService);

  success(message: string) {
    this.snack.open(message, undefined, { duration: 2500, panelClass: 'toast-ok', direction: this.i18n.dir() });
  }
  info(message: string) {
    this.snack.open(message, undefined, { duration: 3500, direction: this.i18n.dir() });
  }
  error(err: unknown, fallbackKey = 'errors.generic') {
    this.snack.open(this.message(err, fallbackKey), this.i18n.lang() === 'ar' ? 'تمام' : 'OK', { duration: 6000, panelClass: 'toast-error', direction: this.i18n.dir() });
  }
  /** Best human message for an HttpErrorResponse / ApiError. */
  message(err: unknown, fallbackKey = 'errors.generic'): string {
    const body = (err as { error?: ApiError })?.error ?? (err as ApiError);
    const m = body?.message;
    if (m && typeof m === 'object') return this.i18n.l(m);
    if (typeof m === 'string' && m) return m;
    if (body?.code) {
      const k = `errors.${body.code}`;
      const t = this.i18n.t(k);
      if (t && t !== k) return t;
    }
    return this.i18n.t(fallbackKey);
  }
}
