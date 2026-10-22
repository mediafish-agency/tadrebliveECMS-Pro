/**
 * The «ECMS Pro» app's store screenshots (Phase 8, P8-R; docs/PHASE8-APPS-PLAN.md §6.6; captions in
 * docs/design/copy/app-store/{ar,en}.md): one screen of the app's own web build, on the showcase stack's «مركز النور
 * التعليمي», per device project of showcase.config.ts (`app-iphone`, `app-ipad`, `app-android`, `app-android-tablet`) and
 * per language. File: .tmp/showcase/app-shots/<device>/<key>.<ar|en>.png.
 *
 * `needs` says what must be merged before a shot can be taken: the shots whose screens are not built yet are listed so
 * the set is complete the day they land, and are skipped (with the reason) until then — never a mock-up.
 */
import type { Page } from '@playwright/test';

export type AppDevice = 'app-iphone' | 'app-ipad' | 'app-android' | 'app-android-tablet';
export type AppNeed = 'M2' | 'M3' | 'M4' | 'A1' | 'A2';

export interface AppShotKit {
  page: Page;
  lang: 'ar' | 'en';
  device: AppDevice;
  /** the app's own URL for an in-app path (the API port and the Ionic mode in the query) */
  url: (path: string) => string;
  t: (ar: string, en: string) => string;
}

export interface AppShot {
  key: string;
  devices: readonly AppDevice[];
  /** the in-app path opened first */
  path: string;
  prepare?: (k: AppShotKit) => Promise<void>;
  /** a selector that must be visible before the capture */
  wait?: string;
  /** what must be merged first; the shot is skipped (reported) while any is missing */
  needs?: readonly AppNeed[];
  /** the store caption it illustrates (ar.md / en.md «لقطات الشاشة», 1–5), when it is one of the five */
  caption?: number;
  alt: { ar: string; en: string };
}

const PHONES: readonly AppDevice[] = ['app-iphone', 'app-android'];
const TABLETS: readonly AppDevice[] = ['app-ipad', 'app-android-tablet'];
const ALL: readonly AppDevice[] = [...PHONES, ...TABLETS];

export const APP_SHOTS: readonly AppShot[] = [
  // M1 (built): the first screens, before any sign-in
  {
    key: 'app.picker',
    devices: ALL,
    path: '/',
    wait: 'ion-content',
    alt: { ar: 'شاشة «إضافة مركز»: عنوان المركز، أو مسح رمز QR، أو «نسيت عنوان المركز؟»', en: 'The “Add a center” screen: the center’s address, a QR scan, or “Forgot your center’s address?”' },
  },
  {
    key: 'app.picker.typed',
    devices: PHONES,
    path: '/',
    wait: 'ion-input',
    prepare: async ({ page }) => {
      await page.locator('ion-input input').first().fill('alnour');
    },
    alt: { ar: 'كتابة عنوان المركز alnour في «إضافة مركز»', en: 'Typing the center’s address, alnour, in “Add a center”' },
  },
  // M2–M4 (the store set's five captions): taken once their screens are merged
  {
    key: 'app.staff.scan',
    devices: PHONES,
    path: '/',
    needs: ['A1', 'M2'],
    caption: 1,
    alt: { ar: 'تسجيل الحضور بمسح بطاقة الطالب', en: 'Checking in by scanning the student’s card' },
  },
  {
    key: 'app.staff.collect',
    devices: PHONES,
    path: '/',
    needs: ['A1', 'M2'],
    caption: 2,
    alt: { ar: 'تحصيل دفعة ومشاركة الإيصال', en: 'Collecting a payment and sharing the receipt' },
  },
  {
    key: 'app.portal.child',
    devices: PHONES,
    path: '/',
    needs: ['A2', 'M3'],
    caption: 3,
    alt: { ar: 'متابعة حضور الابن ودرجاته', en: 'Following a child’s attendance and marks' },
  },
  {
    key: 'app.kiosk.ready',
    devices: TABLETS,
    path: '/',
    needs: ['A1', 'M4'],
    caption: 4,
    alt: { ar: 'جهاز الحضور الذاتي على جهاز لوحي: «امسح بطاقتك»', en: 'The self check-in device on a tablet: “Scan your card”' },
  },
  {
    key: 'app.slots',
    devices: PHONES,
    path: '/',
    needs: ['A1', 'M2'],
    caption: 5,
    alt: { ar: 'كل المراكز في تطبيق واحد', en: 'All your centers in one app' },
  },
];
