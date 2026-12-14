ALTER TABLE "person_profile" DROP COLUMN "car_colour";--> statement-breakpoint
ALTER TABLE "person_profile" DROP COLUMN "car_image";--> statement-breakpoint
ALTER TABLE "person_profile" DROP COLUMN "car_image_type";--> statement-breakpoint
ALTER TABLE "person_profile" DROP COLUMN "car_image_version";--> statement-breakpoint
UPDATE "person_profile" SET "car_body" = NULL WHERE "car_body" NOT IN ('coupe', 'suv');
