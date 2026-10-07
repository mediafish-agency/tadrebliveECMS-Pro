/**
 * Receipts and the center logo: the paper sizes, the public receipt (the QR on a printed receipt opens it) and the
 * staff one, the logo limits and the error codes of both. Its own module (not api.ts) so the web app's first bundle
 * carries none of it: only the lazy receipt and settings pages use it.
 */
import type { L } from './i18n.js';
import type { CenterSettings, StudentBalance } from './api.js';

/** Receipt paper: A5 sheet, or an 80 mm / 58 mm thermal roll (the printer's roll setting decides the length). */
export const RECEIPT_PAPERS = ['a5', '80mm', '58mm'] as const;
export type ReceiptPaper = (typeof RECEIPT_PAPERS)[number];

/**
 * The center logo (PUT API.settings.centerLogo, multipart field `file`): PNG, JPEG or WebP, recognized by its bytes
 * (never SVG). The browser scales it to `targetSide` px before the upload; the server refuses more than `maxBytes`
 * (413 logo_too_large) or a side longer than `maxSide` px (422 logo_too_big_dimensions).
 */
export const LOGO_LIMITS = { maxBytes: 300 * 1024, maxSide: 1024, targetSide: 512 } as const;
export const LOGO_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type LogoMime = (typeof LOGO_MIMES)[number];

/**
 * A logo URL the app may show: a same-origin path (the uploaded logo, `/api/public/center-logo?v=<etag>`). A link to
 * another site (the old «رابط الشعار» field) is never rendered: the CSP blocks it (img-src 'self' data: blob:).
 */
export function renderableLogo(url: string | null | undefined): string | null {
  const u = url?.trim();
  return u && /^\/(?![/\\])\S*$/.test(u) ? u : null;
}

/** One line of a receipt: what the money paid (a month, an installment…) or the advance credit it left. */
export interface ReceiptLine {
  description: string;
  groupName: string | null;
  periodMonth: string | null;
  amount: number;
}

/**
 * GET API.publicReceipt(token) (no sign-in, center host): what the QR on a printed receipt opens. A whitelist —
 * never the cashier's name, internal ids or the student's phone.
 */
export interface PublicReceiptData {
  /** `logoUrl` is renderable (renderableLogo) or null */
  center: Pick<CenterSettings, 'nameAr' | 'nameEn' | 'logoUrl' | 'phone' | 'address' | 'receiptFooter' | 'receiptPaper'>;
  /** `state` 'void' = the payment was voided (the receipt shows «ملغى») */
  payment: { receiptNo: string; paymentDate: string; createdAt: string; amount: number; method: string; reference: string | null; state: string; notes: string | null };
  student: { code: string; name: string };
  lines: ReceiptLine[];
  /** the student's balance after this payment (balanceAt 'payment'), or today's (balanceAt 'now': older or voided payments) */
  balanceAfter: StudentBalance;
  balanceAt: 'payment' | 'now';
  /** the QR link: `https://<slug>.<base domain>/r/<token>` */
  publicUrl: string;
}

/** GET API.billing.receipt(id) (staff): the public receipt plus the ids, the student's phone and the cashier. */
export interface ReceiptData extends PublicReceiptData {
  payment: PublicReceiptData['payment'] & { id: number };
  student: PublicReceiptData['student'] & { id: number; phone: string | null };
  receivedBy: string | null;
}

/**
 * One line of a refund voucher («إيصال استرداد»), built from the refund's stored breakdown (a reprint never changes):
 * `credit` from the student's credit (+), `released` a cancelled charge's paid money (+), `settled` dues the
 * released money paid first (−), `deduction` kept by the center (−), `kept` left as the student's credit (−).
 * The signed amounts add up to the refunded amount.
 */
export interface RefundVoucherLine {
  kind: 'credit' | 'released' | 'settled' | 'deduction' | 'kept';
  description: string;
  groupName: string | null;
  periodMonth: string | null;
  /** positive; `sign` says whether it adds to the refund or is taken off it */
  amount: number;
  sign: 1 | -1;
}

/**
 * Note of the «مبلغ مستقطع» charge a refund records for what the center keeps (kind 'extra', paid from the credit). Stored
 * on the installment: keep it byte-identical (the English UI shows its own text for it).
 */
export const REFUND_DEDUCTION_NOTE = 'مبلغ مستقطع عند الاسترداد';

/** GET API.refunds.voucher(id) (payment:refund or refund:read): the printable «إيصال استرداد». No public link, no QR. */
export interface RefundVoucherData {
  center: PublicReceiptData['center'];
  refund: {
    id: number;
    refundNo: string;
    refundDate: string;
    /** ISO timestamp */
    createdAt: string;
    amount: number;
    deduction: number;
    method: string;
    reference: string | null;
    reason: string;
    notes: string | null;
    /** 'void' = cancelled («إلغاء الاسترداد»): the voucher shows the banner and the stamp */
    state: string;
    voidReason: string | null;
    deactivated: boolean;
  };
  /** «صُرف إلى» */
  student: { id: number; code: string; name: string; phone: string | null };
  lines: RefundVoucherLine[];
  /** the student's balance right after the refund (taken in the same transaction) */
  balanceAfter: StudentBalance;
  /** groups the student was withdrawn from by this refund */
  withdrawnGroups: string[];
  /** general plans closed by this refund (names in the request's language) */
  closedPlans: string[];
  paidBy: string | null;
}

/**
 * 22 base64url characters: the token of a receipt's public link. 128 random bits from collectPayment; the receipts that
 * existed before tenant migration 0008 got 122 from its default (a UUID v4's bytes).
 */
export const RECEIPT_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

/** Error codes of the public receipt and the center logo (ApiError.code), with their HTTP status and message. */
export const RECEIPT_ERRORS = {
  /** a malformed or unknown receipt token */
  receipt_link_invalid: {
    status: 404,
    message: { ar: 'رابط الإيصال غير صحيح أو لم يعد متاحًا.', en: 'This receipt link is not valid or no longer available.' },
  },
  /** PUT logo without a file */
  logo_required: { status: 422, message: { ar: 'اختر صورة الشعار أولًا.', en: 'Choose the logo image first.' } },
  /** PUT logo over LOGO_LIMITS.maxBytes (300 KB; plain text, so the web bundle does not carry the arithmetic) */
  logo_too_large: {
    status: 413,
    message: { ar: 'حجم الشعار أكبر من 300 كيلوبايت. اختر صورة أصغر.', en: 'The logo is larger than 300 KB. Choose a smaller image.' },
  },
  /** not a PNG / JPEG / WebP (by its bytes): SVG, GIF, text… */
  logo_invalid_type: {
    status: 422,
    message: { ar: 'يجب أن يكون الشعار صورة بصيغة PNG أو JPEG أو WebP.', en: 'The logo must be a PNG, JPEG or WebP image.' },
  },
  /** a side over LOGO_LIMITS.maxSide px (1024) */
  logo_too_big_dimensions: {
    status: 422,
    message: { ar: 'أبعاد الشعار أكبر من 1024 بكسل. اختر صورة أصغر.', en: 'The logo is larger than 1024 pixels. Choose a smaller image.' },
  },
  /** GET the logo of a center that has none */
  logo_not_found: { status: 404, message: { ar: 'لا يوجد شعار للمركز.', en: 'The center has no logo.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type ReceiptErrorCode = keyof typeof RECEIPT_ERRORS;
