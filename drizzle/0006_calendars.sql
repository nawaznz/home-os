CREATE TABLE "calendar_access" (
	"account_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"calendar_key" text NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "calendar_access_account_id_calendar_key_pk" PRIMARY KEY("account_id","calendar_key")
);
--> statement-breakpoint
CREATE TABLE "calendar_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"google_sub" text,
	"secret" text NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_event" (
	"household_id" uuid NOT NULL,
	"calendar_key" text NOT NULL,
	"event_id" text NOT NULL,
	"ical_uid" text,
	"all_day" boolean NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"start_date" date,
	"end_date" date,
	"title" text,
	"location" text,
	"busy" boolean NOT NULL,
	"tentative" boolean NOT NULL,
	"for_whom" text,
	"recurring" boolean NOT NULL,
	CONSTRAINT "calendar_event_household_id_calendar_key_event_id_pk" PRIMARY KEY("household_id","calendar_key","event_id")
);
--> statement-breakpoint
CREATE TABLE "calendar_pref" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"household_id" uuid NOT NULL,
	"default_calendar_key" text
);
--> statement-breakpoint
CREATE TABLE "calendar_source" (
	"household_id" uuid NOT NULL,
	"calendar_key" text NOT NULL,
	"name" text NOT NULL,
	"shown" boolean NOT NULL,
	"owner" text NOT NULL,
	"colour" text NOT NULL,
	"privacy" text DEFAULT 'full' NOT NULL,
	"kitchen" boolean DEFAULT true NOT NULL,
	"family" boolean DEFAULT false NOT NULL,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_source_household_id_calendar_key_pk" PRIMARY KEY("household_id","calendar_key")
);
--> statement-breakpoint
ALTER TABLE "calendar_access" ADD CONSTRAINT "calendar_access_account_id_calendar_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."calendar_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_access" ADD CONSTRAINT "calendar_access_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_account" ADD CONSTRAINT "calendar_account_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_account" ADD CONSTRAINT "calendar_account_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_pref" ADD CONSTRAINT "calendar_pref_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_pref" ADD CONSTRAINT "calendar_pref_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_source" ADD CONSTRAINT "calendar_source_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_access_key_idx" ON "calendar_access" USING btree ("household_id","calendar_key");--> statement-breakpoint
CREATE INDEX "calendar_account_household_idx" ON "calendar_account" USING btree ("household_id");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_account_google_idx" ON "calendar_account" USING btree ("user_id","google_sub");--> statement-breakpoint
CREATE INDEX "calendar_event_time_idx" ON "calendar_event" USING btree ("household_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_source_one_family_idx" ON "calendar_source" USING btree ("household_id") WHERE "calendar_source"."family";