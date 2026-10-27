/**
 * R6 (2026-10-27): the help pictures of the features shipped 2026-10-24 → 2026-10-27 (docs/design/copy/coverage.md
 * rows 32–34):
 *   28 lists-filters-export     steps 7–8 «إجراءات» and «تعديل جماعي» (the enrollments' start date «من»)
 *   32 my-settings-and-devices  step 7 «الصورة الشخصية» (the teacher's «إعداداتي», the crop window, «الملف الشخصي»)
 *                               and the pictures of the steps it renumbered (8 and 9): their rings carry the new numbers,
 *                               so they are new keys (step12–step14); the old step6–step8 stay in the manifest unused
 *   34 center-reset             «إعادة تهيئة بيانات المركز» of the owner: the section, the dialog's three steps (a code is
 *                               sent — OTP_DELIVERY=log —, never confirmed), the progress page, the sign-in after it
 *   14 portal                   the teachers' photos in the portal (their consent: scripts/showcase/seed.ts, step R6)
 * Nothing here changes the center for good: the mass edit and the reset are cancelled before their last button.
 */
import { API, TID, type PortalLoginLinkResponse } from '@ecms/shared';
import { png } from '../../helpers/png.js';
import { A, DESK, PHONE, tab, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { CENTER_URL, SLUG } from '../lib/world.js';

/** Opens a dialog or a menu by a click and waits for it. */
async function open(k: ShotKit, trigger: string, shown: string): Promise<void> {
  await k.page.locator(trigger).first().click();
  await k.page.locator(shown).first().waitFor({ state: 'visible', timeout: 20_000 });
  await k.settle();
  await k.page.waitForTimeout(300);
}

/* ------------------------------------------------------------------ 28: the enrollments' «تعديل جماعي» */

/** The first three enrollments of the list selected, then «إجراءات» open. */
async function threeSelected(k: ShotKit): Promise<void> {
  for (const i of [0, 1, 2]) await k.page.locator(`${tid(TID.list.row(i))} input[type="checkbox"]`).first().check();
  await k.tid(TID.list.bulk).waitFor();
  await open(k, tid(TID.list.bulk), tid('list-mass-edit'));
}

/** The menu closed and the selection cleared (the next view starts from the same list). */
async function unselect(k: ShotKit): Promise<void> {
  await k.page.keyboard.press('Escape');
  const clear = k.page.getByRole('button', { name: k.t('إلغاء التحديد', 'Clear selection'), exact: true });
  if (await clear.isVisible().catch(() => false)) await clear.click();
}

/* ------------------------------------------------------------------ 32: «الصورة الشخصية» */

/** The teacher with a photo and the portal consent (scripts/showcase/seed.ts, step R6: the math teacher, «أحمد سمير»). */
const teacherUser = (k: ShotKit): number => k.facts.users.teacher.id;

/** A picture to crop: abstract shapes (never a person), 900 × 700. */
const PICTURE = {
  name: 'photo.png', mimeType: 'image/png',
  buffer: png(900, 700, (x, y) => {
    const d1 = (x - 360) ** 2 + (y - 300) ** 2;
    const d2 = (x - 560) ** 2 + (y - 420) ** 2;
    if (d1 < 170 ** 2) return [242, 181, 68, 255];
    if (d2 < 130 ** 2) return [233, 241, 242, 255];
    return [15 + Math.round((x / 900) * 30), 83 + Math.round((y / 700) * 60), 99 + Math.round((x / 900) * 40), 255];
  }),
};

/* ------------------------------------------------------------------ 34: «إعادة تهيئة بيانات المركز» */

/** The reset dialog opened from the section, through its steps up to `upTo` (never «إعادة التهيئة»). */
async function resetDialog(k: ShotKit, upTo: 'warn' | 'slug' | 'code'): Promise<void> {
  await open(k, tid(TID.centerReset.open), tid(TID.centerReset.dialog));
  if (upTo === 'warn') {
    await k.tid(TID.centerReset.ackExport).check();
    await k.tid(TID.centerReset.ackFinal).check();
    await k.settle();
    return;
  }
  await k.tid(TID.centerReset.ackExport).check();
  await k.tid(TID.centerReset.ackFinal).check();
  await k.tid(TID.centerReset.next).click();
  await k.tid(TID.centerReset.slug).fill(SLUG);
  await k.settle();
  if (upTo === 'slug') return;
  // the code (OTP_DELIVERY=log: written to the API's log, never sent); a second view within a minute waits for the cooldown
  for (let attempt = 0; ; attempt++) {
    await k.tid(TID.centerReset.sendCode).click();
    const shown = await k.page.locator(`${tid(TID.centerReset.code)}, ${tid(TID.centerReset.error)}`).first();
    await shown.waitFor({ timeout: 20_000 });
    if (await k.tid(TID.centerReset.code).isVisible().catch(() => false)) break;
    if (attempt > 0) throw new Error(`the reset code was refused: ${await k.tid(TID.centerReset.error).innerText()}`);
    await k.page.waitForTimeout(62_000);
  }
  await k.settle();
}

/** The dialog closed with «إلغاء» (nothing was confirmed). */
async function closeReset(k: ShotKit): Promise<void> {
  const cancel = k.page.locator(tid(TID.centerReset.dialog)).getByRole('button', { name: k.t('إلغاء', 'Cancel'), exact: true });
  if (await cancel.isVisible().catch(() => false)) await cancel.click();
}

/** The page's second boot check fails (as it would while the center answers 503): /reset-progress keeps waiting. */
let bootChecks = 0;
const holdBoot = async (route: import('@playwright/test').Route): Promise<void> => {
  bootChecks++;
  if (bootChecks === 1) await route.continue();
  else await route.abort('failed');
};
const isBoot = (u: URL): boolean => u.pathname === '/api/boot';

export const HELP_SHOTS_D: Shot[] = [
  /* ================= 28 lists-filters-export: steps 7–8 */
  {
    key: 'help.lists-filters-export.step7', role: 'owner', path: A('/m/enrollment'), views: DESK, wait: tid(TID.list.table),
    prepare: threeSelected,
    after: unselect,
    highlights: [{ target: tid(TID.list.bulk), step: 7 }, { target: tid('list-mass-edit'), step: 8 }],
    alt: { ar: 'قائمة «الاشتراكات» وفيها 3 اشتراكات محددة، و«إجراءات» مفتوحة على «تعديل جماعي»', en: 'The Enrollments list with 3 enrollments selected, and Actions open on Mass edit' },
  },
  {
    key: 'help.lists-filters-export.step8', role: 'owner', path: A('/m/enrollment'), views: DESK, wait: tid(TID.list.table),
    prepare: async (k) => {
      await threeSelected(k);
      await open(k, tid('list-mass-edit'), tid('mass-edit-value'));
      await k.tid('mass-edit-value').pressSequentially('01102026');
      // the calendar closed by a click on the window's text (Escape would close the window itself)
      await k.page.locator('ecms-mass-edit-dialog .lead').click();
      await k.tid('mass-edit-apply').click();
      await k.tid('confirm-ok').waitFor({ timeout: 20_000 });
      await k.settle();
    },
    after: async (k) => {
      const cancel = k.page.getByRole('button', { name: k.t('إلغاء', 'Cancel'), exact: true });
      if (await cancel.isVisible().catch(() => false)) await cancel.click();
      await unselect(k);
    },
    highlights: [{ target: tid('confirm-ok'), step: 8 }],
    alt: { ar: 'تأكيد «تعديل جماعي»: سيتغير «من» إلى 01/10/2026 في 3 سجلات، مع إعادة حساب المستحقات غير المسددة', en: 'The Mass edit confirmation: From changes to 01/10/2026 in 3 records, with the unpaid dues recalculated' },
  },

  /* ================= 32 my-settings-and-devices: step 7 and the renumbered steps 8–9 */
  {
    key: 'help.my-settings-and-devices.step9', role: 'teacher', path: A('/settings/me'), views: DESK, wait: tid('avatar-change'),
    prepare: async (k) => { await k.page.locator(`${tid('avatar-consent-stamp')}, ${tid('avatar-consent')}`).first().waitFor(); await k.settle(); },
    highlights: [{ target: tid('me-name-edit') }, { target: tid('avatar-change'), step: 7 }, { target: 'ecms-avatar-editor .consent' }],
    alt: { ar: '«إعداداتي» لمدرس: الاسم والصورة، و«تغيير الصورة»، و«اعرض صورتي للطلاب وأولياء الأمور في البوابة» مفعّلًا', en: 'A teacher’s My settings: the name and photo, Change photo, and Show my photo to students and guardians in the portal, on' },
  },
  {
    key: 'help.my-settings-and-devices.step10', role: 'owner', path: A('/settings/me'), views: DESK, wait: tid('avatar-change'),
    prepare: async (k) => {
      await open(k, tid('avatar-change'), tid('avatar-crop'));
      await k.tid('avatar-crop-file').setInputFiles(PICTURE);
      await k.page.locator(`${tid('avatar-crop')} image-cropper img, ${tid('avatar-crop')} img`).first().waitFor({ timeout: 20_000 });
      await k.settle();
      await k.page.waitForTimeout(500);
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: tid('avatar-crop-save'), step: 7 }],
    alt: { ar: 'نافذة «الصورة الشخصية»: إطار القص فوق الصورة المختارة، و«حفظ الصورة»', en: 'The Profile photo window: the crop frame over the chosen picture, and Save photo' },
  },
  {
    key: 'help.my-settings-and-devices.step11', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    prepare: async (k) => {
      await open(k, tid(`user-actions-${teacherUser(k)}`), tid(`user-profile-${teacherUser(k)}`));
      await open(k, tid(`user-profile-${teacherUser(k)}`), tid('user-profile-dialog'));
      await k.tid('avatar-consent-stamp').waitFor({ timeout: 20_000 });
      await k.settle();
    },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: [{ target: 'ecms-user-profile-dialog .consent' }],
    alt: { ar: 'نافذة «الملف الشخصي» لمدرس: الاسم، والصورة، و«بموافقة المدرس» بتاريخ الموافقة', en: 'A teacher’s Profile window: the name, the photo, and With the teacher’s consent with its date' },
  },
  {
    key: 'help.my-settings-and-devices.step12', role: 'public', path: A('/login'), views: DESK, wait: tid('login-forgot'),
    highlights: [{ target: tid('login-forgot'), step: 8 }],
    alt: { ar: 'صفحة دخول المركز: «نسيت كلمة المرور؟» لمالك المركز', en: 'The center’s sign-in page: Forgot your password? for the center’s owner' },
  },
  {
    key: 'help.my-settings-and-devices.step13', role: 'public', path: A('/forgot-password'), views: DESK, wait: tid('forgot-mobile'),
    prepare: async (k) => { await k.tid('forgot-mobile').locator('input').first().fill('01000000010').catch(async () => k.tid('forgot-mobile').fill('01000000010')); await k.settle(); },
    highlights: [{ target: tid('forgot-send'), step: 8 }],
    alt: { ar: '«نسيت كلمة المرور؟»: رقم محمول المالك، ثم «إرسال الرمز»', en: 'Forgot your password?: the owner’s mobile number, then Send the code' },
  },
  {
    key: 'help.my-settings-and-devices.step14', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    prepare: async (k) => { await open(k, tid(`user-actions-${teacherUser(k)}`), tid(`user-profile-${teacherUser(k)}`)); },
    after: async (k) => { await k.page.keyboard.press('Escape'); },
    highlights: (k) => [
      { target: tid(`user-profile-${teacherUser(k)}`), step: 7 },
      { target: `xpath=//*[normalize-space()="${k.t('كلمة مرور جديدة', 'New password')}"]/ancestor-or-self::button[1]`, step: 9 },
    ],
    alt: { ar: '«المستخدمون» بصورهم: «الملف الشخصي» و«كلمة مرور جديدة» من إجراءات المستخدم', en: 'Users with their photos: Profile and New password in a user’s actions' },
  },

  /* ================= 34 center-reset «إعادة تهيئة بيانات المركز» */
  {
    key: 'help.center-reset.step1', role: 'owner', path: A('/settings/center/reset'), views: DESK, wait: tid(TID.centerReset.section),
    // taller than the desk view: «إعادة تهيئة البيانات» is the last of the sections' list
    viewport: { width: 1440, height: 1040 },
    highlights: [
      { target: tid('settings-tab-reset'), step: 1 },
      { target: `${tid(TID.centerReset.section)} .notice.warn`, step: 2 },
      { target: tid(TID.centerReset.open), step: 3 },
    ],
    alt: { ar: '«إعادة تهيئة البيانات» في «إعدادات المركز»: ما يُحذف نهائيًا وما يبقى، والتصدير أولًا، و«إعادة تهيئة بيانات المركز»', en: 'Reset data in Center settings: what is deleted for good and what stays, exporting first, and Reset the center\'s data' },
  },
  {
    key: 'help.center-reset.step2', role: 'owner', path: A('/settings/center/reset'), views: DESK, wait: tid(TID.centerReset.open),
    prepare: (k) => resetDialog(k, 'warn'),
    after: closeReset,
    highlights: [{ target: tid(TID.centerReset.next), step: 3 }],
    alt: { ar: 'نافذة إعادة التهيئة: أعداد ما سيُحذف، وتنبيها الموقع المنشور وواتساب للأعمال، والإقراران، و«التالي»', en: 'The reset window: the counts of what goes, the published-website and WhatsApp Business warnings, the two checkboxes and Next' },
  },
  {
    key: 'help.center-reset.step3', role: 'owner', path: A('/settings/center/reset'), views: DESK, wait: tid(TID.centerReset.open),
    prepare: (k) => resetDialog(k, 'slug'),
    after: closeReset,
    highlights: [{ target: tid(TID.centerReset.sendCode), step: 4 }],
    alt: { ar: 'الاسم المختصر للمركز مكتوبًا، ورقم محمول المالك مخفيًا جزئيًا، و«إرسال الرمز»', en: 'The center\'s slug typed, the owner\'s mobile number partly hidden, and Send code' },
  },
  {
    key: 'help.center-reset.step4', role: 'owner', path: A('/settings/center/reset'), views: DESK, wait: tid(TID.centerReset.open),
    prepare: (k) => resetDialog(k, 'code'),
    after: closeReset,
    highlights: [{ target: tid(TID.centerReset.confirm), step: 5 }],
    alt: { ar: 'خانات رمز التحقق، والعد التنازلي لإعادة الإرسال، و«إعادة التهيئة»', en: 'The verification code boxes, the countdown to resend, and Reset' },
  },
  {
    key: 'help.center-reset.step5', role: 'public', path: A('/login'), views: DESK, wait: tid('login-forgot'),
    prepare: async (k) => {
      bootChecks = 0;
      await k.page.route(isBoot, holdBoot);
      await k.go(A('/reset-progress'));
      await k.tid(TID.centerReset.progress).waitFor({ timeout: 20_000 });
      await k.settle();
    },
    after: async (k) => { await k.page.unroute(isBoot, holdBoot); },
    alt: { ar: 'صفحة «جارٍ إعادة تهيئة بيانات المركز»: تنتقل إلى تسجيل الدخول وحدها عند الانتهاء', en: 'The Resetting the center\'s data page: it moves on to the sign-in page by itself once done' },
  },
  {
    key: 'help.center-reset.step6', role: 'public', path: A('/login?centerReset=1'), views: DESK, wait: tid(TID.centerReset.done),
    highlights: [{ target: tid(TID.centerReset.done), step: 6 }],
    alt: { ar: 'صفحة الدخول بعد إعادة التهيئة: «تمت إعادة تهيئة بيانات المركز. سجّل الدخول بكلمة المرور نفسها.»', en: 'The sign-in page after the reset: The center\'s data was reset. Sign in with the same password.' },
  },

  /* ================= 14 portal: the teachers' photos (with their consent) */
  {
    key: 'help.portal.step10', role: 'guardian', path: '/portal', views: PHONE, wait: tid('portal-shell'),
    prepare: async (k) => {
      const id = k.actor('portal');
      if (!(await k.page.getByTestId(`portal-child-${id}`).isVisible().catch(() => false))) {
        if (await k.page.getByTestId('portal-notice').isVisible().catch(() => false)) await k.tid('portal-notice-accept').click();
        else await guardianLink(k, id);
        if (await k.page.getByTestId('portal-notice').isVisible().catch(() => false)) await k.tid('portal-notice-accept').click();
        await k.tid(`portal-child-${id}`).waitFor({ timeout: 30_000 });
      }
      await k.tid(`portal-child-${id}`).click();
      await k.page.waitForURL(/\/portal\/s\//);
      await k.settle();
      await tab(k, 'المواعيد', 'Schedule');
      await k.page.locator(`${tid('portal-section-schedule')} img`).first().waitFor({ timeout: 20_000 });
      await k.settle();
    },
    highlights: [{ target: `${tid('portal-section-schedule')} ecms-user-avatar >> nth=0` }],
    alt: { ar: '«المواعيد» في البوابة: مجموعتا الطالب، وبجوار اسم كل مدرس صورته التي وافق على عرضها', en: 'The portal’s Schedule: the student’s two groups, each teacher’s photo beside their name, shown with their consent' },
  },
];

/** A staff sign-in link to the portal for the student's guardian, opened in the guardian's browser (help-b.ts's way). */
async function guardianLink(k: ShotKit, studentId: number): Promise<void> {
  const api = await k.owner();
  const s = await api.get<{ guardianPhone: string }>(`/api/m/student/${studentId}`);
  const phone = s.guardianPhone.startsWith('+20') ? `0${s.guardianPhone.slice(3)}` : s.guardianPhone;
  const link = await api.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId, phone });
  await k.page.goto(link.url.replace(/^https?:\/\/[^/]+/, CENTER_URL));
  await k.page.locator(`${tid('portal-notice')}, ${tid(`portal-child-${studentId}`)}`).first().waitFor({ timeout: 30_000 });
  await k.settle();
}
