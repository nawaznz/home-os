CREATE TABLE "grocery_aisle" (
	"household_id" uuid NOT NULL,
	"name_key" text NOT NULL,
	"aisle" text NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "grocery_aisle_household_id_name_key_pk" PRIMARY KEY("household_id","name_key")
);
--> statement-breakpoint
ALTER TABLE "grocery_aisle" ADD CONSTRAINT "grocery_aisle_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;