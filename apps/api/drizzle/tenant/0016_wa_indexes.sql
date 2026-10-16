-- Two indexes for WhatsApp retention (Phase 5, P: whatsapp/retention.ts purgeWhatsappData R25) and reminder_log.wa_status (Q5-R4). EXPAND-ONLY, added after
-- 0015 went to production (0015 is never edited): the previous release does not need them, so a rollback is the symlink
-- switch.
--   wa_messages_media_idx (media_id, partial): deleting a wa_media row (ON DELETE SET NULL on wa_messages.media_id)
--     finds the messages that point at it without a scan of wa_messages.
--   wa_outbox_conversation_idx (conversation_id, partial): deleting a conversation (ON DELETE CASCADE on
--     wa_outbox.conversation_id) finds its outbox rows without a scan of wa_outbox.
--   reminder_log.wa_status (Q5-R4, the final follow-up; 0016 was not deployed yet): the status of a `wa_api` row's
--     message, copied when the message row goes («حذف المحادثة», retention R25: wa_message_id becomes null) — a send
--     Meta refused stays «not sent». Nullable, no default: a catalog-only change (no table rewrite); the previous
--     release never reads it.
-- Safe to run again: IF NOT EXISTS.
-- Locks: each CREATE INDEX takes SHARE on its table (writes wait for the build, reads never). Both tables are written only
--   once a center's WhatsApp is ACTIVE (none at this release's deploy), so the builds are instant; the ADD COLUMN takes a
--   brief ACCESS EXCLUSIVE on reminder_log (catalog only); bounded by the migrator's lock_timeout otherwise.
CREATE INDEX IF NOT EXISTS "wa_messages_media_idx" ON "wa_messages" USING btree ("media_id") WHERE "wa_messages"."media_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wa_outbox_conversation_idx" ON "wa_outbox" USING btree ("conversation_id") WHERE "wa_outbox"."conversation_id" is not null;--> statement-breakpoint
ALTER TABLE "reminder_log" ADD COLUMN IF NOT EXISTS "wa_status" text;
