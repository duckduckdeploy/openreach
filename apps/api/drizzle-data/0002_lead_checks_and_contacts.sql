CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"lead_id" uuid,
	"creator_id" uuid,
	"channel" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"contacted_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_one_person" CHECK (num_nonnulls("contacts"."lead_id", "contacts"."creator_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "lead_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"lead_ids" uuid[] NOT NULL,
	"parts" text[] NOT NULL,
	"again" boolean DEFAULT false NOT NULL,
	"max_cost_usd" double precision NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stopping" boolean DEFAULT false NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"error" text,
	"heartbeat_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_screenshots" (
	"lead_id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"image" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "next_contact_on" date;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "last_contacted_on" date;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "checks" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "score" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "drafts" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "next_contact_on" date;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "last_contacted_on" date;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "outreach" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_checks" ADD CONSTRAINT "lead_checks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_screenshots" ADD CONSTRAINT "lead_screenshots_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contacts_lead_idx" ON "contacts" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "contacts_creator_idx" ON "contacts" USING btree ("creator_id");--> statement-breakpoint
CREATE INDEX "contacts_project_idx" ON "contacts" USING btree ("project_id","contacted_on");--> statement-breakpoint
CREATE INDEX "lead_checks_project_idx" ON "lead_checks" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_checks_active_unique" ON "lead_checks" USING btree ("project_id") WHERE "lead_checks"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "lead_screenshots_user_idx" ON "lead_screenshots" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "creators_due_idx" ON "creators" USING btree ("project_id","next_contact_on");--> statement-breakpoint
CREATE INDEX "leads_due_idx" ON "leads" USING btree ("project_id","next_contact_on");--> statement-breakpoint
-- Leads saved before this: the score their Google Maps facts give (leadReasons in packages/shared/src/reasons.ts).
UPDATE "leads" SET "score" = CASE WHEN "data"->>'status' = 'CLOSED_PERMANENTLY' THEN 0 ELSE
  (CASE WHEN coalesce("domain", '') = '' OR "domain" ~ '(^|\.)(facebook\.com|instagram\.com|linktr\.ee|tiktok\.com|x\.com|twitter\.com|yelp\.com|business\.site|wa\.me|linkedin\.com|youtube\.com)$' THEN 40 ELSE 0 END)
  + (CASE WHEN "rating" < 4 AND "reviews" >= 5 THEN 15 ELSE 0 END)
  + (CASE WHEN coalesce("reviews", 0) < 10 THEN 10 ELSE 0 END) END;
