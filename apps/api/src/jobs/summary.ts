import { sendSummary } from "../services/summary";
import { defineJob } from "./queue";

defineJob("summary.send", 2, async ({ userId }, log) => {
  const result = await sendSummary(userId);
  if (result !== "sent") log.info({ userId, result }, "summary not sent");
});
