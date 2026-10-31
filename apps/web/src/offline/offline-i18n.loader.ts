import { Injectable } from '@angular/core';
import type { Translation, TranslocoLoader } from '@jsverse/transloco';

/** The texts travel inside the bundle: the shell's CSP lets a page fetch nothing but IPC. */
const FILES: Readonly<Record<string, () => Promise<{ default: unknown }>>> = {
  ar: () => import('../../public/i18n/ar.json'),
  en: () => import('../../public/i18n/en.json'),
  'pos/ar': () => import('../../public/i18n/pos/ar.json'),
  'pos/en': () => import('../../public/i18n/pos/en.json'),
  'payments/ar': () => import('../../public/i18n/payments/ar.json'),
  'payments/en': () => import('../../public/i18n/payments/en.json'),
  'attendance/ar': () => import('../../public/i18n/attendance/ar.json'),
  'attendance/en': () => import('../../public/i18n/attendance/en.json'),
  'inventory/ar': () => import('../../public/i18n/inventory/ar.json'),
  'inventory/en': () => import('../../public/i18n/inventory/en.json'),
  'tour/ar': () => import('../../public/i18n/tour/ar.json'),
  'tour/en': () => import('../../public/i18n/tour/en.json'),
};

@Injectable({ providedIn: 'root' })
export class OfflineI18nLoader implements TranslocoLoader {
  async getTranslation(path: string): Promise<Translation> {
    const load = FILES[path];
    if (!load) throw new Error(`offline: no bundled texts for ${path}`);
    return (await load()).default as Translation;
  }
}
