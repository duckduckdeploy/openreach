import { checkReviews } from "../services/reviews";
import { defineJob } from "./queue";

defineJob("reviews.check", 4, async ({ watchId }) => {
  await checkReviews(watchId);
});
