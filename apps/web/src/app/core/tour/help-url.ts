import type { Lang } from '@ecms/shared';
import { platformUrl } from '../context/host-guards';

/**
 * A help article's path in the interface language. Definitions name the Arabic path (`/help/<category>/<slug>`); the
 * platform site serves the English article under `/en` (`/en/help/<category>/<slug>`, like every English page of
 * ecms-site). Any other path is left as it is.
 */
export function helpPath(path: string, lang: Lang): string {
  return lang === 'en' && /^\/help(?:[/?#]|$)/.test(path) ? `/en${path}` : path;
}

/** «اقرأ الدليل الكامل» / «دليل هذه الصفحة»: the article on the platform site, absolute, in the interface language. */
export function tourHelpUrl(platformHost: string, path: string, lang: Lang, loc?: Pick<Location, 'protocol' | 'port'>): string {
  return loc ? platformUrl(platformHost, helpPath(path, lang), loc) : platformUrl(platformHost, helpPath(path, lang));
}
