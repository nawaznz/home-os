CREATE TABLE "routes_usage" (
	"day" date PRIMARY KEY NOT NULL,
	"trip" integer DEFAULT 0 NOT NULL,
	"leave" integer DEFAULT 0 NOT NULL
);
