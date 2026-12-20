// A shared cap avoids divergent worker counts across packages. Turbo runs several suites
// together, so Vitest's per-package CPU defaults oversubscribe the runner and make timing
// assertions flaky. Limiting Turbo concurrency alone still lets each package spawn a full
// CPU-sized pool.
//
// Local runs need the same bound because developer machines also share CPUs with other work.
// This file must remain in Turbo's test inputs or changing the cap would replay results cached
// under the old bound.

import { availableParallelism } from "node:os";

/**
 * 5 keeps the whole suite near the runner's core count without starving apps/web, which holds
 * ~78% of the repo's test files and is the critical path. apps/ingest and apps/consumer instead
 * set fileParallelism to false in their Cloudflare Workers test configs.
 *
 * Clamped rather than hardcoded, because a numeric maxWorkers is NOT capped by the available
 * CPUs. On a 2-core machine vitest's own default would be 1 and a bare 5 would RAISE the worker
 * count -- the opposite of the point -- so a small laptop or a small CI container would be made
 * worse by this file. The clamp only ever lowers the default, never raises it.
 */
export const MAX_TEST_WORKERS = Math.max(1, Math.min(5, availableParallelism() - 1));
