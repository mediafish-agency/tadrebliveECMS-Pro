/**
 * The small pictures of the «كيف تبدأ» steps (STEP_VISUALS): the code boxes and the center-address field (the printed
 * card is CARD_UI). The `.otp` / `.slug` wrappers are added by mocks/index.ts.
 * GENERATED from the M1.1 mocks (docs/design/mock/home.html and home-en.html) and kept in step with them by hand:
 * markup and texts as the mock draws them. `<!--QR-->`, `<!--BARCODE-->`, `<!--TADREB-->` are filled by mocks/index.ts.
 * Static drawings authored here, never data: index.ts wraps them with trusted().
 */
import type { L } from '@ecms/shared';

/** Step 1 (instant signup): the six code boxes. */
export const OTP_DRAWING: L = {
  ar: `
    <span class="lbl">رمز التأكيد</span>
    <span class="boxes"><span>4</span><span>8</span><span>1</span><span>9</span><span class="cur"></span><span></span></span>
    <span class="sent">تم إرسال الرمز في رسالة نصية</span>
  `,
  en: `
    <span class="lbl">Confirmation code</span>
    <span class="boxes"><span>4</span><span>8</span><span>1</span><span>9</span><span class="cur"></span><span></span></span>
    <span class="sent">Code sent by text message</span>
  `,
};

/** Step 2: the center-address field with its availability. */
export const SLUG_DRAWING: L = {
  ar: `
    <span class="lbl">رابط مركزك</span>
    <span class="field"><b>alnour</b><span>.ecms.tadreb.live</span></span>
    <span class="ok"><svg class="i"><use href="#i-circle-check"/></svg>هذا الرابط متاح</span>
  `,
  en: `
    <span class="lbl">Your center’s address</span>
    <span class="field"><b>alnour</b><span>.ecms.tadreb.live</span></span>
    <span class="ok"><svg class="i"><use href="#i-circle-check"/></svg>This address is available</span>
  `,
};
