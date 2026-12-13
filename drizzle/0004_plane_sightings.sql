CREATE TABLE "plane_sighting" (
	"household_id" uuid NOT NULL,
	"day" date NOT NULL,
	"hex" text NOT NULL,
	"callsign" text,
	"first_seen" timestamp with time zone NOT NULL,
	CONSTRAINT "plane_sighting_household_id_day_hex_pk" PRIMARY KEY("household_id","day","hex")
);
--> statement-breakpoint
ALTER TABLE "plane_sighting" ADD CONSTRAINT "plane_sighting_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;