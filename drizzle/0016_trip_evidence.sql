CREATE TABLE "arrival_key" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arrival_key_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "device" ADD COLUMN "network_hash" text;--> statement-breakpoint
ALTER TABLE "device" ADD COLUMN "network_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "leg_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "leg_progress" real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "announced_eta" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "eta_news" text;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "eta_news_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "eta_news_arrives" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trip" ADD COLUMN "asked_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "arrival_key" ADD CONSTRAINT "arrival_key_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arrival_key" ADD CONSTRAINT "arrival_key_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;