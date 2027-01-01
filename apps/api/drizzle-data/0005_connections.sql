CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"secret_enc" text NOT NULL,
	"signing_enc" text,
	"token_hash" text,
	"hint" text,
	"events" text[] DEFAULT '{}'::text[] NOT NULL,
	"list" text,
	"active" boolean DEFAULT true NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_error" text,
	"busy_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connections_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "hubspot_id" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "hubspot_for" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "hubspot_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connections_project_idx" ON "connections" USING btree ("project_id");