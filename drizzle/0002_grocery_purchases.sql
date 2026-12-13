CREATE TABLE "grocery_purchase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name_key" text NOT NULL,
	"name" text NOT NULL,
	"bought_by" uuid,
	"bought_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "grocery_purchase" ADD CONSTRAINT "grocery_purchase_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grocery_purchase" ADD CONSTRAINT "grocery_purchase_bought_by_app_user_id_fk" FOREIGN KEY ("bought_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grocery_purchase_name_idx" ON "grocery_purchase" USING btree ("household_id","name_key","bought_at");--> statement-breakpoint
CREATE INDEX "grocery_purchase_item_idx" ON "grocery_purchase" USING btree ("item_id","bought_at");