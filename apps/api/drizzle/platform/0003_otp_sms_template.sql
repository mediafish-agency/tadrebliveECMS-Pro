-- Phase 1 integration: the default Arabic OTP SMS template becomes ONE SMS. Arabic is UCS-2 (70 characters in a single
-- part); 0002's default was 83 characters with a 6-digit code (two parts on every send). The new text is 68:
--   «رمز التحقق في ECMS Pro: {{code}}. صالح لمدة 5 دقائق، لا تشاركه مع أحد.»
-- Only the stored `otp` row whose Arabic template is still 0002's default changes (an operator's own text on
-- /admin/settings/otp is left alone); its version moves on, so a console editor holding the old row gets 409
-- setting_stale instead of writing the old text back. Data only (one row of platform_settings, no lock on tenants or
-- platform_admins: no NOWAIT preamble). Idempotent: a second run matches nothing.
UPDATE "platform_settings"
   SET "value" = jsonb_set("value", '{smsTemplate,ar}', to_jsonb('رمز التحقق في ECMS Pro: {{code}}. صالح لمدة 5 دقائق، لا تشاركه مع أحد.'::text)),
       "version" = "version" + 1,
       "updated_at" = now()
 WHERE "key" = 'otp'
   AND "value" #>> '{smsTemplate,ar}' = 'رمز التحقق في ECMS Pro هو {{code}}، وهو صالح لمدة 5 دقائق. لا تشارك هذا الرمز مع أحد.';
