CREATE TABLE "renewal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"name" text NOT NULL,
	"due_on" date NOT NULL,
	"repeat_months" integer,
	"owner" text NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "renewal_repeat" CHECK ("renewal"."repeat_months" is null or "renewal"."repeat_months" between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "renewal_notice" (
	"renewal_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"stage" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "renewal_notice_renewal_id_due_on_stage_pk" PRIMARY KEY("renewal_id","due_on","stage")
);
--> statement-breakpoint
ALTER TABLE "person_profile" ADD COLUMN "push_renewals" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "renewal_notice" ADD CONSTRAINT "renewal_notice_renewal_id_renewal_id_fk" FOREIGN KEY ("renewal_id") REFERENCES "public"."renewal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "renewal_household_idx" ON "renewal" USING btree ("household_id","due_on");