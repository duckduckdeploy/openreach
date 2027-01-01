CREATE TABLE "place_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"watch_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"review_id" text NOT NULL,
	"author" text,
	"rating" double precision,
	"text" text DEFAULT '' NOT NULL,
	"url" text,
	"published_at" timestamp with time zone,
	"owner_answer" text,
	"status" text DEFAULT 'new' NOT NULL,
	"draft" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_brands" (
	"user_id" text PRIMARY KEY NOT NULL,
	"name" text,
	"logo" "bytea",
	"logo_type" text,
	"credit" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"data" jsonb NOT NULL,
	"share_token" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_share_token_unique" UNIQUE("share_token")
);
--> statement-breakpoint
CREATE TABLE "review_watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"place_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"rating" double precision,
	"total_reviews" integer,
	"schedule" text DEFAULT 'weekly' NOT NULL,
	"checking_since" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"last_failed_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "monthly_limit_usd" double precision;--> statement-breakpoint
ALTER TABLE "place_reviews" ADD CONSTRAINT "place_reviews_watch_id_review_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."review_watches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_watches" ADD CONSTRAINT "review_watches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "place_reviews_unique" ON "place_reviews" USING btree ("watch_id","review_id");--> statement-breakpoint
CREATE INDEX "place_reviews_project_idx" ON "place_reviews" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "reports_project_idx" ON "reports" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_watches_unique" ON "review_watches" USING btree ("project_id","place_id");--> statement-breakpoint
CREATE INDEX "review_watches_due_idx" ON "review_watches" USING btree ("next_run_at");