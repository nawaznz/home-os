ALTER TABLE "person_profile" ADD COLUMN "car_image" "bytea";--> statement-breakpoint
ALTER TABLE "person_profile" ADD COLUMN "car_image_type" text;--> statement-breakpoint
ALTER TABLE "person_profile" ADD COLUMN "car_image_version" integer DEFAULT 0 NOT NULL;