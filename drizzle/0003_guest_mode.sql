ALTER TABLE "household" ADD COLUMN "guest_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "household" ADD COLUMN "guest_pin_hash" text;