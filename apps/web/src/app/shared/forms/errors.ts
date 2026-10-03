import type { ValidationErrors } from '@angular/forms';
import type { L } from '@ecms/shared';
import type { TextSource } from '../i18n/engine-text';

/** Server (422) issue stored on a control as errors.server */
export interface ServerError {
  code: string;
  message?: L;
}

const CORE_KEYS: Record<string, string> = { required: 'errors.required', phone_eg: 'errors.phone_eg', nid_eg: 'errors.nid_eg' };

/** Human message for the first error of a control (Arabic-first, Egyptian tone). */
export function errorText(errors: ValidationErrors | null | undefined, i18n: TextSource): string {
  if (!errors) return '';
  const server = errors['server'] as ServerError | undefined;
  if (server) {
    if (server.message) return i18n.l(server.message);
    const k = `errors.${server.code}`;
    const t = i18n.t(k);
    return t && t !== k ? t : i18n.t('errors.validation');
  }
  const [key, value] = Object.entries(errors)[0] ?? [];
  if (!key) return '';
  if (CORE_KEYS[key]) return i18n.t(CORE_KEYS[key]);
  const params = typeof value === 'object' && value ? (value as Record<string, unknown>) : {};
  switch (key) {
    case 'maxlength': return i18n.t('engine.errors.maxlength', { n: params['requiredLength'] });
    case 'min': return i18n.t('engine.errors.min', { n: params['min'] });
    case 'max': return i18n.t('engine.errors.max', { n: params['max'] });
    case 'email': return i18n.t('engine.errors.email');
    case 'matDatepickerParse': return i18n.t('engine.errors.date');
    case 'time': return i18n.t('engine.errors.time');
    case 'number': return i18n.t('engine.errors.number');
    default: return i18n.t('errors.validation');
  }
}
