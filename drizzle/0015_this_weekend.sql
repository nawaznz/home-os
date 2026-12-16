CREATE TABLE "news_event" (
	"issue_id" uuid NOT NULL,
	"n" integer NOT NULL,
	"event_key" text NOT NULL,
	"title" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_time" text,
	"end_time" text,
	"venue" text,
	"cost" text,
	"link" text,
	"about" text,
	"labels" jsonb NOT NULL,
	CONSTRAINT "news_event_issue_id_n_pk" PRIMARY KEY("issue_id","n")
);
--> statement-breakpoint
CREATE TABLE "news_issue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"guid" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"complete" boolean NOT NULL,
	"tries" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "news_source" (
	"source" text PRIMARY KEY NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "news_usage" (
	"day" date PRIMARY KEY NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "weekend_choice" (
	"household_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"kind" text NOT NULL,
	"vote" integer DEFAULT 0 NOT NULL,
	"adding_at" timestamp with time zone,
	"calendar_event_key" text,
	CONSTRAINT "weekend_choice_household_id_event_key_pk" PRIMARY KEY("household_id","event_key")
);
--> statement-breakpoint
CREATE TABLE "weekend_notice" (
	"household_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "weekend_notice_household_id_day_pk" PRIMARY KEY("household_id","day")
);
--> statement-breakpoint
ALTER TABLE "person_profile" ADD COLUMN "push_weekend" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "news_event" ADD CONSTRAINT "news_event_issue_id_news_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."news_issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekend_choice" ADD CONSTRAINT "weekend_choice_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekend_notice" ADD CONSTRAINT "weekend_notice_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "news_issue_guid_idx" ON "news_issue" USING btree ("source","guid");