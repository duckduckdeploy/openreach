import { sendNews } from "../services/connections";
import { defineJob } from "./queue";

defineJob("connection.send", 4, async ({ connectionId, news }) => {
  await sendNews(connectionId, news);
});
