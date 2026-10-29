/**
 * «الجولة الإرشادية» (tour-int, 2026-10-29; docs/TOURS.md): the pictures of help 39 `guided-tours`. The start checklist's
 * own pictures are re-shot under their keys (seven steps and «أرني كيف» now): help 01's `help.create-your-center.step4`
 * (shots/help-a.ts) and the category's `og.help.getting-started` (shots/og.ts).
 *   39 guided-tours  step1  the welcome tour (desk: its first card; phone: the side menu open on its second step)
 *                    step2  a screen's own tour (the students list, its search step) and the card's buttons
 *                    step3  the top bar's «؟» menu (the trial twin's owner: «ابدأ مركزك» shows while the list does)
 *                    step4  «ابدأ مركزك خطوة بخطوة» with «أرني كيف» (the trial twin: only the logo done)
 *                    step5  «أرني كيف» of «أضف أول مدرس»: the new teacher's form, the task card docked in a corner
 *                    step6  the portal's «؟» menu on a guardian's phone
 * Tours never start by themselves in an automated browser (TourService / the portal's rules: navigator.webdriver), so
 * every shot opens its tour from «؟» or «أرني كيف», as a user replays one. Nothing here changes the center's data: the
 * task tour stops on the form, before «حفظ»; a tour closed with Esc only records itself as seen for that user.
 */
import { API, TID, type PortalLoginLinkResponse } from '@ecms/shared';
import { A, ALL, DESK, PHONE, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { CENTER_URL } from '../lib/world.js';

/** the tour card on screen, its move over (reduced motion: no transition) and the page settled */
async function cardShown(k: ShotKit): Promise<void> {
  await k.tid(TID.tour.card).waitFor({ state: 'visible', timeout: 20_000 });
  await k.page.waitForTimeout(400);
  await k.settle();
}

/** «؟» in the top bar, then one of its entries (TID.tour.page / TID.tour.welcome): the tour's first card */
async function fromHelp(k: ShotKit, entry: string): Promise<void> {
  await k.tid(TID.tour.help).click();
  await k.tid(TID.tour.menu).waitFor({ state: 'visible', timeout: 20_000 });
  await k.tid(entry).click();
  await cardShown(k);
}

/** «التالي» `n` times, each time until the next step is on screen */
async function next(k: ShotKit, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    const before = await k.tid(TID.tour.progress).innerText();
    await k.tid(TID.tour.next).click();
    await k.page.waitForFunction(
      ([id, was]) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() !== was,
      [TID.tour.progress, before.trim()] as const, { timeout: 20_000 },
    );
  }
  await cardShown(k);
}

/** the tour closed (Esc = «تخطي الجولة»), so the next shot of the view starts on a clean page */
async function closeTour(k: ShotKit): Promise<void> {
  if (await k.page.getByTestId(TID.tour.card).isVisible().catch(() => false)) await k.page.keyboard.press('Escape');
  await k.page.keyboard.press('Escape');
}

/** the view's guardian on the portal's «الطلاب» (a staff sign-in link, the privacy notice accepted once) */
async function guardianHome(k: ShotKit): Promise<void> {
  const studentId = k.actor('portal');
  if (await k.page.getByTestId(`portal-child-${studentId}`).isVisible().catch(() => false)) return;
  if (!(await k.page.getByTestId('portal-notice').isVisible().catch(() => false))) {
    const api = await k.owner();
    const s = await api.get<{ guardianPhone: string }>(`/api/m/student/${studentId}`);
    const phone = s.guardianPhone.startsWith('+20') ? `0${s.guardianPhone.slice(3)}` : s.guardianPhone;
    const link = await api.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId, phone });
    // the API names the door's host; the link's token works on it as it is
    await k.page.goto(link.url.replace(/^https?:\/\/[^/]+/, CENTER_URL));
    await k.page.locator(`${tid('portal-notice')}, ${tid(`portal-child-${studentId}`)}`).first().waitFor({ timeout: 30_000 });
  }
  if (await k.page.getByTestId('portal-notice').isVisible().catch(() => false)) await k.tid('portal-notice-accept').click();
  await k.tid(`portal-child-${studentId}`).waitFor({ timeout: 30_000 });
  await k.settle();
}

export const HELP_SHOTS_E: Shot[] = [
  /* ================= 39 guided-tours «الجولة الإرشادية وقائمة البدء» */
  {
    key: 'help.guided-tours.step1', role: 'owner', path: A('/'), views: ALL, wait: tid(TID.tour.help),
    // the desk: the welcome tour's greeting; a phone: its next step, the side menu opened by the tour
    prepare: async (k) => {
      await fromHelp(k, TID.tour.welcome);
      if (k.device === 'phone') await next(k, 1);
    },
    after: closeTour,
    // a phone's card spans the screen: the step's badge would be cut at its edge, so the phone picture has no ring
    highlights: (k) => (k.device === 'phone' ? [] : [{ target: tid(TID.tour.card), step: 1 }]),
    alt: { ar: '«الجولة الترحيبية»: بطاقتها على الصفحة الرئيسية، وعلى الهاتف تفتح القائمة الجانبية', en: 'The welcome tour: its card on the home page; on a phone it opens the side menu' },
  },
  {
    key: 'help.guided-tours.step2', role: 'owner', path: A('/m/student'), views: DESK, wait: tid(TID.cp.search),
    prepare: async (k) => { await fromHelp(k, TID.tour.page); await next(k, 1); },
    after: closeTour,
    highlights: [{ target: tid(TID.tour.card), step: 2 }, { target: tid(TID.tour.never), step: 3 }],
    alt: { ar: 'جولة قائمة «الطلاب»: خطوة البحث، و«تخطي الجولة» و«عدم إظهار الجولات تلقائيًا» في بطاقتها', en: 'The Students list’s tour: its search step, with Skip tour and Don’t show tours automatically on its card' },
  },
  {
    key: 'help.guided-tours.step3', role: 'trial-owner', path: '/', views: DESK, wait: tid(TID.onboarding.card),
    prepare: async (k) => {
      await k.tid(TID.tour.help).click();
      await k.tid(TID.tour.setup).waitFor({ state: 'visible', timeout: 20_000 });
      await k.settle();
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: tid(TID.tour.menu), step: 4 }],
    alt: { ar: 'قائمة زر «؟»: «جولة في هذه الصفحة» و«الجولة الترحيبية» و«ابدأ مركزك» و«دليل هذه الصفحة» و«تشغيل الجولات تلقائيًا»', en: 'The “?” menu: Tour of this page, Welcome tour, Set up your center, This page’s guide and Run tours automatically' },
  },
  {
    key: 'help.guided-tours.step4', role: 'trial-owner', path: '/', views: DESK, wait: tid(TID.onboarding.card),
    highlights: [{ target: tid(TID.onboarding.card), step: 6 }, { target: tid(TID.onboarding.showMe('teacher')), step: 7 }],
    alt: { ar: 'قائمة «ابدأ مركزك خطوة بخطوة» لمركز جديد: اكتملت خطوة الشعار، و«أرني كيف» بجوار «أضف أول مدرس»', en: 'The Set up your center step by step list of a new center: the logo step done, and Show me how beside Add your first teacher' },
  },
  {
    key: 'help.guided-tours.step5', role: 'trial-owner', path: '/', views: DESK, wait: tid(TID.onboarding.card),
    // «أرني كيف» → «المدرسون» with the card on «جديد» → «جديد» → the form, the card docked in a bottom corner (no «حفظ»)
    prepare: async (k) => {
      await k.tid(TID.onboarding.showMe('teacher')).click();
      await k.page.waitForURL(/\/m\/teacher(?:[?#]|$)/, { timeout: 20_000 });
      await cardShown(k);
      await k.tid(TID.cp.new).click();
      await k.page.waitForURL(/\/m\/teacher\/new(?:[?#]|$)/, { timeout: 20_000 });
      await k.tid(TID.form.field('nameAr')).waitFor({ state: 'visible', timeout: 20_000 });
      await k.page.waitForFunction((id) => !!document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim(), TID.tour.progress, { timeout: 20_000 });
      await cardShown(k);
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); await k.go('/'); },
    highlights: [{ target: tid(TID.tour.card), step: 7 }],
    alt: { ar: '«أرني كيف» لخطوة «أضف أول مدرس»: نموذج المدرس الجديد، وبطاقة الجولة في ركن أسفل الشاشة', en: 'Show me how for Add your first teacher: the new teacher form, and the tour’s card in a bottom corner' },
  },
  {
    key: 'help.guided-tours.step6', role: 'guardian', path: '/portal', views: PHONE, wait: tid('portal-shell'),
    prepare: async (k) => {
      await guardianHome(k);
      await k.tid(TID.tour.help).click();
      await k.tid(TID.tour.menu).waitFor({ state: 'visible', timeout: 20_000 });
      await k.settle();
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: tid(TID.tour.menu), step: 8 }],
    alt: { ar: 'زر «؟» في البوابة على هاتف ولي الأمر: «جولة في هذه الصفحة» و«الجولة الترحيبية» و«دليل هذه الصفحة» و«تشغيل الجولات تلقائيًا»', en: 'The portal’s “?” on a guardian’s phone: Tour of this page, Welcome tour, This page’s guide and Run tours automatically' },
  },
];
