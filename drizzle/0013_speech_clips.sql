CREATE TABLE "speech_clip" (
	"hash" text PRIMARY KEY NOT NULL,
	"audio" "bytea" NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "speech_usage" (
	"day" date PRIMARY KEY NOT NULL,
	"made" integer DEFAULT 0 NOT NULL
);
