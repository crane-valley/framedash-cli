import type { ApiError } from "@framedash/api-client";

export function apiErrorMessage(err: ApiError): string {
	if (err.status !== 429) return err.message;
	const retryAfter = err.retryAfter;
	if (retryAfter !== undefined) return `Rate limit exceeded (429). Retry after ${retryAfter}s.`;
	const reset = err.headers.get("X-RateLimit-Reset");
	const resetNum = reset ? Number(reset) : Number.NaN;
	// The server (apps/web/src/lib/api-rate-limit.ts, setRateLimitHeaders)
	// emits this header as a millisecond unix timestamp, not seconds --
	// parse it directly, no *1000 conversion.
	const resetStr =
		!Number.isNaN(resetNum) && resetNum > 0 ? new Date(resetNum).toLocaleTimeString() : "unknown";
	return `Rate limit exceeded (429). Resets at ${resetStr}.`;
}
