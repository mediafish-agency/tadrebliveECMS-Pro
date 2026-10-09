/**
 * The editable system pages (docs/SAAS-DESIGN.md §5.3): ecms-site answers 404 / 500 with them, looked up by kind (they
 * have no path of their own), always `noindex`. Copy: docs/design/copy/system-pages.md (which mirrors this file). The
 * «إعادة المحاولة» button of the 500 page reloads the requested page, so it is site-kit's, not a link here.
 */
import { l, link, pageHero, section, seo } from '../kit.js';
import type { SeedPage } from '../types.js';

const HOME = () => link('الصفحة الرئيسية', 'Home page', '/');
const HELP = () => link('مركز المساعدة', 'Help center', '/help');

export const NOT_FOUND_PAGE: SeedPage = {
  slug: '404',
  kind: 'system_404',
  title: l('الصفحة غير موجودة', 'Page not found'),
  nav: { header: false, footer: false, order: 0 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('sys404hero', 'hero', 'centered', pageHero(
        l('الصفحة غير موجودة', 'Page not found'),
        l('ربما تغيّر رابط هذه الصفحة أو حُذفت. يمكنك العودة إلى الصفحة الرئيسية أو البحث في مركز المساعدة.',
          'This page may have moved or been removed. Go back to the home page or search the help center.'),
        HOME(), HELP(),
      ), { band: 'paper' }),
      section('sys404center', 'rich-text', 'narrow', {
        body: l(
          'تبحث عن مركزك؟ يعمل كل مركز على رابطه الخاص، مثل alnour.ecms.tadreb.live. [دخول](/signin)',
          'Looking for your center? Every center has its own address, such as alnour.ecms.tadreb.live. [Sign in](/signin)',
        ),
      }, { band: 'white' }),
    ],
    seo: seo('الصفحة غير موجودة', 'ربما تغيّر رابط هذه الصفحة أو حُذفت.', 'Page not found', 'This page may have moved or been removed.', true),
  },
};

export const SERVER_ERROR_PAGE: SeedPage = {
  slug: '500',
  kind: 'system_500',
  title: l('حدث خطأ', 'Something went wrong'),
  nav: { header: false, footer: false, order: 0 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('sys500hero', 'hero', 'centered', pageHero(
        l('حدث خطأ', 'Something went wrong'),
        l('تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل. وإن كنت تعمل على مركزك، فالنظام نفسه يعمل على رابط مركزك كالمعتاد.',
          'This page cannot be shown right now. Try again in a moment. If you were working in your center, the system itself keeps running on your center’s address.'),
        HOME(),
      ), { band: 'paper' }),
    ],
    seo: seo('حدث خطأ', 'تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل.', 'Something went wrong', 'This page cannot be shown right now. Try again in a moment.', true),
  },
};
