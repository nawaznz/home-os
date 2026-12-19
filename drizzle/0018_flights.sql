CREATE TABLE "flight" (
	"household_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"leg" integer NOT NULL,
	"ident" text NOT NULL,
	"event_start" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"chosen_fa_id" text,
	"data" jsonb,
	"candidates" jsonb,
	"checked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone,
	"calls" integer DEFAULT 0 NOT NULL,
	"misses" integer DEFAULT 0 NOT NULL,
	"paused" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flight_household_id_event_key_leg_pk" PRIMARY KEY("household_id","event_key","leg")
);
--> statement-breakpoint
CREATE TABLE "flight_notice" (
	"household_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"leg" integer NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flight_notice_household_id_event_key_leg_kind_pk" PRIMARY KEY("household_id","event_key","leg","kind")
);
--> statement-breakpoint
CREATE TABLE "flight_override" (
	"household_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"idents" text[] NOT NULL,
	"set_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flight_override_household_id_event_key_pk" PRIMARY KEY("household_id","event_key")
);
--> statement-breakpoint
CREATE TABLE "flight_usage" (
	"household_id" uuid NOT NULL,
	"period" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "flight_usage_household_id_period_pk" PRIMARY KEY("household_id","period")
);
--> statement-breakpoint
ALTER TABLE "calendar_event" ADD COLUMN "flight_idents" text[];--> statement-breakpoint
ALTER TABLE "person_profile" ADD COLUMN "push_flights" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "flight" ADD CONSTRAINT "flight_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flight_notice" ADD CONSTRAINT "flight_notice_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flight_override" ADD CONSTRAINT "flight_override_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flight_override" ADD CONSTRAINT "flight_override_set_by_app_user_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flight_usage" ADD CONSTRAINT "flight_usage_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flight_next_idx" ON "flight" USING btree ("next_check_at");