/**
 * The API errors of the center website (@ecms/shared site/center-dto.ts CENTER_SITE_ERROR_CODES) with their status and
 * bilingual message (Egyptian MSA, docs/ARABIC-STYLE.md), for tableError(). The CMS codes (cms_stale_draft,
 * cms_if_match_required, cms_invalid_section, cms_doc_too_large, cms_slug_taken, cms_slug_invalid, cms_not_found,
 * cms_media_*, cms_preview_invalid, cms_key_missing, cms_poster_unavailable) keep their meaning on center pages
 * (../errors.ts cmsError).
 */
import type { CenterSiteErrorCode, L } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';

/** Codes of this API beyond the shared list (reported to the lead as a contract request). */
export type CenterSiteExtraCode = 'site_page_fixed';

export const SITE_ERRORS: Readonly<Record<CenterSiteErrorCode | CenterSiteExtraCode, { status: number; message: L }>> = {
  site_publish_invalid: { status: 422, message: { ar: 'راجع الملاحظات قبل النشر', en: 'Fix the listed issues before publishing' } },
  site_payload_too_large: {
    status: 422,
    message: { ar: 'حجم الموقع أكبر من المسموح به. قلّل عدد الصفحات أو الصور ثم حاول مرة أخرى.', en: 'The website is too large. Remove some pages or images and try again.' },
  },
  site_custom_pages_limit: { status: 409, message: { ar: 'وصلت إلى الحد الأقصى للصفحات الإضافية (20 صفحة)', en: 'You reached the limit of 20 extra pages' } },
  site_media_quota: {
    status: 409,
    message: { ar: 'امتلأت المساحة المتاحة لصور الموقع. احذف صورًا غير مستخدمة ثم حاول مرة أخرى.', en: 'The website’s media space is full. Delete unused images and try again.' },
  },
  site_theme_contrast: {
    status: 422,
    message: { ar: 'الألوان المختارة غير واضحة بالقدر الكافي. اختر ألوانًا أكثر تباينًا.', en: 'The chosen colors do not contrast enough. Choose stronger colors.' },
  },
  site_canonical_invalid: { status: 422, message: { ar: 'هذا النطاق غير موثّق لهذا المركز', en: 'This domain is not a verified domain of this center' } },
  site_consent_missing: { status: 422, message: { ar: 'يلزم تأكيد موافقة ولي الأمر قبل النشر', en: 'The guardian’s consent must be confirmed before publishing' } },
  not_implemented: { status: 501, message: { ar: 'هذه الخدمة غير متاحة بعد', en: 'Not implemented yet' } },
  inquiry_invalid: { status: 422, message: { ar: 'راجع البيانات المدخلة ثم حاول مرة أخرى', en: 'Check the details and try again' } },
  inquiry_rate_limited: { status: 429, message: { ar: 'تم إرسال طلبات كثيرة. حاول مرة أخرى لاحقًا.', en: 'Too many requests. Please try again later.' } },
  inquiry_origin: { status: 403, message: { ar: 'تعذّر إرسال الطلب. أعد تحميل الصفحة ثم حاول مرة أخرى.', en: 'The request could not be sent. Reload the page and try again.' } },
  form_rejected: { status: 400, message: { ar: 'تعذّر إرسال الطلب. أعد تحميل الصفحة ثم حاول مرة أخرى.', en: 'The request could not be sent. Reload the page and try again.' } },
  site_page_fixed: { status: 409, message: { ar: 'لا يمكن حذف صفحات الموقع الأساسية', en: 'The website’s main pages cannot be deleted' } },
};

export const siteError = (code: CenterSiteErrorCode | CenterSiteExtraCode, details?: Record<string, unknown>) => tableError(SITE_ERRORS, code, details);
