ALTER TABLE "mentions" ADD COLUMN "ai_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "monitor_runs" ADD COLUMN "max_cost_usd" double precision;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "searched_until" jsonb;--> statement-breakpoint
-- Runs already doubled up would break the index: keep the newest active run of each monitor.
UPDATE "monitor_runs" r SET "status" = 'failed', "error" = 'Interrupted before it finished', "finished_at" = now()
WHERE r."status" in ('queued', 'running') AND EXISTS (
  SELECT 1 FROM "monitor_runs" n WHERE n."monitor_id" = r."monitor_id" AND n."status" in ('queued', 'running') AND (n."created_at", n."id") > (r."created_at", r."id")
);--> statement-breakpoint
CREATE UNIQUE INDEX "monitor_runs_active_unique" ON "monitor_runs" USING btree ("monitor_id") WHERE "monitor_runs"."status" in ('queued', 'running');