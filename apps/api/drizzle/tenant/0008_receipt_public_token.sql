-- Receipts: a public link per payment, the balance printed on it, and the center's uploaded logo.
-- payments.public_token: the `/r/<token>` link behind the QR on a receipt (22 base64url characters). The default is
--   volatile, so this ALTER rewrites the table and gives every existing payment its own token (a UUID v4's bytes);
--   collectPayment sets 128 random bits itself. Unique: a token opens exactly one receipt.
-- payments.balance_snapshot: StudentBalance right after the payment (null on older rows: receipts show the live one).
-- center_logo: singleton row with the logo bytes (PNG / JPEG / WebP only), served at GET /api/public/center-logo.
-- Safe to run on a database that already has any of it (IF NOT EXISTS, constraint checked first).
CREATE TABLE IF NOT EXISTS "center_logo" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"data" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"etag" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer,
	CONSTRAINT "center_logo_singleton" CHECK ("center_logo"."id" = 1),
	CONSTRAINT "center_logo_mime_chk" CHECK ("center_logo"."mime" in ('image/png', 'image/jpeg', 'image/webp'))
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "public_token" text DEFAULT rtrim(translate(encode(decode(replace(gen_random_uuid()::text,'-',''),'hex'),'base64'),'+/','-_'),'=') NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "balance_snapshot" jsonb;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_publicToken_unique' AND conrelid = 'payments'::regclass) THEN
		ALTER TABLE "payments" ADD CONSTRAINT "payments_publicToken_unique" UNIQUE("public_token");
	END IF;
END $$;
