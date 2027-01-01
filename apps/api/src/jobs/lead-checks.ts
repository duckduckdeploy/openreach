import { processLeadCheck } from "../services/lead-checks";
import { defineJob } from "./queue";

defineJob("leads.check", 4, async ({ runId }) => {
  await processLeadCheck(runId);
});
