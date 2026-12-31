/**
 * Development stand-in for HybridAPI (made-up data, documented response shapes).
 *
 *   pnpm --filter @openreach/api fake-yepapi        # listens on :4399
 *   HYBRIDAPI_BASE_URL=http://localhost:4399 pnpm dev:api
 *
 * Any key starting with "ha_sk_" or "yep_sk_" is accepted. The server itself is in src/testing/fake-yepapi.ts.
 */
import { startFakeYepApi } from "../src/testing/fake-yepapi";

const fake = await startFakeYepApi(Number(process.env.FAKE_HYBRIDAPI_PORT ?? 4399));
console.log(`Fake HybridAPI listening on ${fake.url} (made-up data)`);
