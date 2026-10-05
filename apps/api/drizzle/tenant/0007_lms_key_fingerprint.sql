-- LMS: the fingerprint of the developer public key a subscription was created / adopted with. Remove / suspend /
-- unsuspend are never sent with another developer account's keys (it could not manage the subscription: the LMS answers
-- a «not found» that looks like a removal). Nullable: rows made before it are checked by the LMS answer only.
ALTER TABLE "lms_subscriptions" ADD COLUMN IF NOT EXISTS "key_fp" text;
