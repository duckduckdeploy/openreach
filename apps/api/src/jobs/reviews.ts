import { checkReviews } from "../services/reviews";
import { defineJob } from "./queue";

defineJob("reviews.check", 4, async ({ watchId, claim }) => {
  await checkReviews(watchId, claim);
});
