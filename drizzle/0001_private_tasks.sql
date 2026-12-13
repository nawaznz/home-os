ALTER TABLE "task" ADD COLUMN "private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "unshared_at_version" bigint;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_private_owner" CHECK (not "task"."private" or ("task"."created_by" is not null and "task"."owner" = "task"."created_by"::text));