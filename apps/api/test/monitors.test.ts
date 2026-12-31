import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { dataDb, schema } from "../src/db";
import { createMonitor, monitorInput, processMonitorRun, startMonitorRun } from "../src/services/monitors";
import { readyUser } from "./client";
import { harness } from "./harness";

it("prices a monitor without saving it, per run and month", async () => {
  const { api, project } = await readyUser();
  const before = harness.fake.requests.length;
  const price = (body: object) => api.ok("POST", `/projects/${project.id}/monitors?dryRun=1`, { kind: "brand", terms: ["Acme"], ...body });
  const { estimate } = await price({ schedule: "daily" });
  expect(estimate.run.min).toBeGreaterThan(0);
  expect(estimate.month.min).toBeGreaterThan(estimate.run.min);
  expect((await price({ schedule: "manual", aiScoring: true })).estimate).toMatchObject({ run: { max: null }, month: { min: 0 } });
  expect(await api.ok("GET", `/projects/${project.id}/monitors`)).toEqual([]);
  expect(harness.fake.requests.length).toBe(before);
});

it("keeps the lookback of a cancelled run, and moves it on once a run completes", async () => {
  const { project } = await readyUser();
  const [owner] = await dataDb.select().from(schema.projects).where(eq(schema.projects.id, project.id));
  const monitor = await createMonitor(project.id, monitorInput.parse({ kind: "brand", terms: ["Acme"] }));
  const run = async () => {
    const { id } = await startMonitorRun(monitor, owner!.userId, "manual");
    await processMonitorRun(id);
    const [done] = await dataDb.select().from(schema.monitorRuns).where(eq(schema.monitorRuns.id, id));
    const [after] = await dataDb.select().from(schema.monitors).where(eq(schema.monitors.id, monitor.id));
    return { status: done!.status, searchesDone: done!.searchesDone, searchesTotal: done!.searchesTotal, lastRunAt: after!.lastRunAt };
  };

  // Cancels the run as soon as it reports progress, as a user pressing Cancel part-way would.
  await harness.dataPg!.exec(`
    create function cancel_run() returns trigger language plpgsql as $$ begin new.status := 'cancelled'; return new; end $$;
    create trigger cancel_run before update on monitor_runs for each row when (new.searches_done > 0) execute function cancel_run();
  `);
  const cancelled = await run();
  expect(cancelled).toMatchObject({ status: "cancelled", lastRunAt: null });
  expect(cancelled.searchesDone).toBeLessThan(cancelled.searchesTotal);

  await harness.dataPg!.exec("drop trigger cancel_run on monitor_runs");
  const completed = await run();
  expect(completed.status).toBe("completed");
  expect(completed.lastRunAt).toBeInstanceOf(Date);
});

it("keeps every setting an edit leaves out", async () => {
  const { api, project } = await readyUser();
  const monitor = await api.ok("POST", `/projects/${project.id}/monitors`, { kind: "topic", terms: ["crm"], excludes: ["jobs"], competitors: ["HubSpot"], sources: ["hackernews"], depth: 20, aiScoring: true, schedule: "monthly" });
  const settings = { terms: ["crm"], excludes: ["jobs"], competitors: ["HubSpot"], sources: ["hackernews"], depth: 20, aiScoring: true, schedule: "monthly" };
  expect(await api.ok("PATCH", `/monitors/${monitor.id}`, { active: false })).toMatchObject({ ...settings, active: false });
  expect(await api.ok("PATCH", `/monitors/${monitor.id}`, { name: "CRM talk" })).toMatchObject({ ...settings, active: false, name: "CRM talk" });
});

it("checks weekly unless told otherwise", async () => {
  const { api, project } = await readyUser();
  expect(await api.ok("POST", `/projects/${project.id}/monitors`, { kind: "brand", terms: ["acme"], sources: ["hackernews"] })).toMatchObject({ schedule: "weekly" });
});
