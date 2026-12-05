import { ApiError } from "@framedash/api-client";
import { apiErrorMessage } from "./api-error-message.js";
import { error, warn } from "./logger.js";
import { type TransientRetryOptions, withTransientRetry } from "./run-profile-test-lib.js";

// The analytics database stops after 15 idle minutes and takes about 2 minutes to resume
// (117-136 s measured), and the first read after the stop is what wakes it.
const RETRY_BUDGET_MS = 180_000;
const RETRY_DELAY_MS = 10_000;

export interface ColdResumeRetry {
	options: TransientRetryOptions;
	retriedFor: () => string | undefined;
}

function errorText(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

export function coldResumeRetry(label: string): ColdResumeRetry {
	const startedAt = Date.now();
	let retried = false;
	return {
		options: {
			sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			now: () => Date.now(),
			budgetMs: RETRY_BUDGET_MS,
			delayMs: RETRY_DELAY_MS,
			onRetry: (err) => {
				if (retried) return;
				retried = true;
				warn(
					`Could not read ${label} (${errorText(err)}); the analytics database may be resuming ` +
						`after an idle period. Retrying every ${RETRY_DELAY_MS / 1000}s for up to ` +
						`${RETRY_BUDGET_MS / 1000}s.`,
				);
			},
		},
		retriedFor: () =>
			retried ? `after retrying for ${Math.round((Date.now() - startedAt) / 1000)}s` : undefined,
	};
}

/**
 * Exits with the text the exit-on-error client prints (or the top-level handler, for a
 * non-API error), so only the retry itself changes what a user sees.
 */
export async function readOrExit<T>(label: string, fetchFn: () => Promise<T>): Promise<T> {
	const retry = coldResumeRetry(label);
	try {
		return await withTransientRetry(fetchFn, retry.options);
	} catch (err) {
		const message = err instanceof ApiError ? apiErrorMessage(err) : errorText(err);
		const retriedFor = retry.retriedFor();
		error(retriedFor ? `${message} (${retriedFor})` : message);
		process.exit(1);
	}
}
