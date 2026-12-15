CREATE TABLE "grocery_choice" (
	"household_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"name" text NOT NULL,
	"stopped" boolean DEFAULT false NOT NULL,
	"skip_week" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grocery_choice_household_id_item_key_pk" PRIMARY KEY("household_id","item_key")
);
--> statement-breakpoint
CREATE TABLE "shop_reminder" (
	"household_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "shop_reminder_household_id_kind_day_pk" PRIMARY KEY("household_id","kind","day")
);
--> statement-breakpoint
ALTER TABLE "person_profile" ADD COLUMN "push_shopping" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "grocery_choice" ADD CONSTRAINT "grocery_choice_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_reminder" ADD CONSTRAINT "shop_reminder_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;