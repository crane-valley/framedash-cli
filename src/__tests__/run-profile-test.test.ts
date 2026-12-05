import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { type ApiClient, ApiError } from "@framedash/api-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runProfileTest } from "../commands/run-profile-test.js";
import type { ApiBuildComparison, ApiMetricDiff } from "../lib/perf-diff-eval.js";
import type { BuildListEntry } from "../lib/run-profile-test-lib.js";

vi.mock("node:child_process", () => ({
	// git rev-parse -> a stable fake SHA/branch. spawn/spawnSync are wired up in
	// beforeEach (the factory cannot reference module-scope helpers -- it is hoisted).
	execFileSync: vi.fn(() => "gitsha\n"),
	spawn: vi.fn(),
	spawnSync: vi.fn(),
}));

vi.mock("../lib/logger.js", () => ({
	log: vi.fn(),
	error: vi.fn(),
	success: vi.fn(),
	warn: vi.fn(),
}));

vi.mock("../lib/create-client.js", () => ({
	createClient: vi.fn(),
}));

import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as createClientModule from "../lib/create-client.js";
import * as loggerModule from "../lib/logger.js";

interface FakeChildOpts {
	status?: number | null;
	signal?: NodeJS.Signals | null;
	error?: Error;
	hang?: boolean;
	pid?: number;
}

/**
 * A minimal ChildProcess stand-in: an EventEmitter with a pid and kill(). Unless
 * `hang` is set it emits "exit" (or "error") on the next microtask so the runner's
 * exit-listener resolves without real timers.
 */
function makeChild(opts: FakeChildOpts = {}): ChildProcess & EventEmitter {
	const child = new EventEmitter() as ChildProcess & EventEmitter;
	(child as { pid?: number }).pid = opts.pid ?? 4321;
	(child as { kill: unknown }).kill = vi.fn();
	if (!opts.hang) {
		queueMicrotask(() => {
			if (opts.error) child.emit("error", opts.error);
			else child.emit("exit", opts.status ?? 0, opts.signal ?? null);
		});
	}
	return child;
}

function mockClient(overrides: Partial<ApiClient> = {}): ApiClient {
	return {
		get: vi.fn(),
		post: vi.fn(),
		patch: vi.fn(),
		delete: vi.fn(),
		projectPath: vi.fn((s: string) => `/api/v1/projects/test-project/${s}`),
		currentProjectId: "test-project",
		withProject: vi.fn(),
		...overrides,
	} as unknown as ApiClient;
}

function diff(metric: ApiMetricDiff["metric"], diffPct: number | null): ApiMetricDiff {
	return {
		metric,
		baselineP50: 10,
		candidateP50: diffPct === null ? null : 10 * (1 + diffPct / 100),
		diffPct,
		isRegression: diffPct !== null && diffPct > 0,
		baselineTail: 20,
		candidateTail: 20,
	};
}

function comparison(diffs: ApiMetricDiff[]): ApiBuildComparison {
	return { baseline: { build_id: "base" }, candidate: { build_id: "cand" }, diffs };
}

const ingested: BuildListEntry[] = [{ build_id: "cand", event_count: 5 }];

function expectExit() {
	const spy = vi.spyOn(process, "exit").mockImplementation((() => {
		throw new Error("process.exit");
	}) as never);
	return { restore: () => spy.mockRestore(), spy };
}

beforeEach(() => {
	vi.clearAllMocks();
	process.env.FRAMEDASH_API_KEY = "fd_test_key";
	process.env.FRAMEDASH_PROJECT_ID = "test-project";
	delete process.env.FRAMEDASH_BASE_URL;
	delete process.env.FRAMEDASH_FORMAT;
	delete process.env.FRAMEDASH_GIT_BRANCH;
	vi.mocked(execFileSync).mockReturnValue("gitsha\n");
	vi.mocked(spawn).mockImplementation(() => makeChild());
	vi.mocked(spawnSync).mockReturnValue({} as never);
});

describe("run-profile-test command", () => {
	it("exits with error when --command is missing", async () => {
		const { restore } = expectExit();
		const client = mockClient();
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(runProfileTest(["--build-id", "cand"])).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("--command is required"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("exits when --fail-on-regression is set without --baseline", async () => {
		const { restore } = expectExit();
		const client = mockClient();
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest(["--command", "game", "--build-id", "cand", "--fail-on-regression"]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(expect.stringContaining("requires --baseline"));
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("exits when --baseline equals the candidate build id", async () => {
		const { restore } = expectExit();
		const client = mockClient();
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest(["--command", "game", "--build-id", "cand", "--baseline", "cand"]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(expect.stringContaining("must differ"));
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("launches the command with the FRAMEDASH_* contract exported", async () => {
		const client = mockClient({
			get: vi.fn().mockResolvedValueOnce([]).mockResolvedValue(ingested),
		});
		vi.mocked(createClientModule.createClient).mockReturnValue(client);
		process.env.FRAMEDASH_API_KEY = "game_ingest_key";

		await runProfileTest([
			"--command",
			"game --headless",
			// The gate uses a distinct read key; it must NOT clobber the game's key.
			"--api-key",
			"cli_read_key",
			"--build-id",
			"cand",
			"--branch",
			"feat/x",
			"--scenario",
			"smoke",
		]);

		expect(spawn).toHaveBeenCalledWith(
			"game --headless",
			expect.objectContaining({
				shell: true,
				stdio: "inherit",
				env: expect.objectContaining({
					FRAMEDASH_BUILD_ID: "cand",
					FRAMEDASH_GIT_BRANCH: "feat/x",
					FRAMEDASH_TEST_SCENARIO: "smoke",
					FRAMEDASH_PROJECT_ID: "test-project",
					FRAMEDASH_API_KEY: "game_ingest_key",
				}),
			}),
		);
		expect(loggerModule.success).toHaveBeenCalledWith(expect.stringContaining("ingested"));
		expect(loggerModule.error).not.toHaveBeenCalled();
	});

	it("propagates a non-zero exit code from the profiling command", async () => {
		const { restore, spy } = expectExit();
		vi.mocked(spawn).mockImplementation(() => makeChild({ status: 7 }));
		const client = mockClient({ get: vi.fn() });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest(["--command", "game", "--build-id", "cand", "--skip-wait"]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(expect.stringContaining("exited with code 7"));
		expect(spy).toHaveBeenCalledWith(7);
		expect(client.get).not.toHaveBeenCalled();
		restore();
	});

	it("fails closed before launch when the pre-run snapshot cannot be read", async () => {
		const { restore } = expectExit();
		const client = mockClient({ get: vi.fn().mockRejectedValueOnce(new Error("503 from API")) });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(runProfileTest(["--command", "game", "--build-id", "cand"])).rejects.toThrow(
			"process.exit",
		);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("Could not read the build's pre-run event count"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("fails closed with a rate-limit message when the pre-run 429 exceeds the retry cap", async () => {
		const { restore } = expectExit();
		const err = new ApiError("rate limited", 429, new Headers(), { retry_after: 200 });
		const client = mockClient({ get: vi.fn().mockRejectedValueOnce(err) });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(runProfileTest(["--command", "game", "--build-id", "cand"])).rejects.toThrow(
			"process.exit",
		);
		expect(loggerModule.error).toHaveBeenCalledWith(expect.stringContaining("hourly rate limit"));
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("fails closed without retrying on a non-retryable 429 (limiter failed closed)", async () => {
		const { restore } = expectExit();
		const err = new ApiError("rate limited", 429, new Headers());
		const get = vi.fn().mockRejectedValue(err);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(runProfileTest(["--command", "game", "--build-id", "cand"])).rejects.toThrow(
			"process.exit",
		);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("temporarily unavailable"),
		);
		expect(get).toHaveBeenCalledTimes(1);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("reports a malformed 429 Retry-After as a fail-closed limiter, not a cap breach", async () => {
		const { restore } = expectExit();
		// A negative retry_after is invalid: the call site must NOT report it as a
		// rate-limit window (that is the isValidRetryAfter gap Gemini flagged).
		const err = new ApiError("rate limited", 429, new Headers(), { retry_after: -5 });
		const get = vi.fn().mockRejectedValue(err);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(runProfileTest(["--command", "game", "--build-id", "cand"])).rejects.toThrow(
			"process.exit",
		);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("temporarily unavailable"),
		);
		expect(loggerModule.error).not.toHaveBeenCalledWith(
			expect.stringContaining("hourly rate limit"),
		);
		expect(get).toHaveBeenCalledTimes(1);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("retries the pre-run snapshot on a 429 with Retry-After, then proceeds", async () => {
		vi.useFakeTimers();
		const err = new ApiError("rate limited", 429, new Headers(), { retry_after: 1 });
		const get = vi
			.fn()
			.mockRejectedValueOnce(err)
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.advanceTimersByTimeAsync(1000);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect(outcome).toBeUndefined();
		expect(loggerModule.warn).toHaveBeenCalledWith(
			expect.stringContaining("Rate limited (429) reading the pre-run event count"),
		);
		expect(loggerModule.success).toHaveBeenCalledWith(
			expect.stringContaining("Profiling run complete"),
		);
		expect(loggerModule.error).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("retries the pre-run snapshot through cold-resume 503s, warns once, then launches", async () => {
		vi.useFakeTimers();
		const unavailable = new ApiError("API error: HTTP 503", 503, new Headers());
		const get = vi
			.fn()
			.mockRejectedValueOnce(unavailable)
			.mockRejectedValueOnce(unavailable)
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect(outcome).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(4);
		expect(spawn).toHaveBeenCalledOnce();
		const coldWarnings = vi
			.mocked(loggerModule.warn)
			.mock.calls.filter(([message]) => String(message).includes("resuming after an idle period"));
		expect(coldWarnings).toHaveLength(1);
		expect(loggerModule.error).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("retries the pre-run snapshot after a client timeout and a refused connection", async () => {
		vi.useFakeTimers();
		const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
		const refused = new TypeError("fetch failed", {
			cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
		});
		const get = vi
			.fn()
			.mockRejectedValueOnce(timeout)
			.mockRejectedValueOnce(refused)
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect(outcome).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(4);
		expect(spawn).toHaveBeenCalledOnce();
		expect(loggerModule.error).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("fails closed before launch once the cold-resume retry budget is spent", async () => {
		vi.useFakeTimers();
		const { restore, spy } = expectExit();
		const get = vi.fn().mockRejectedValue(new ApiError("API error: HTTP 503", 503, new Headers()));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect((outcome as Error).message).toBe("process.exit");
		expect(spy).toHaveBeenCalledWith(1);
		expect(get).toHaveBeenCalledTimes(19);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining(
				"Could not read the build's pre-run event count (API error: HTTP 503) after retrying for 180s. Aborting before launch",
			),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
		vi.useRealTimers();
	});

	it("does not retry a 4xx other than 429 on the pre-run snapshot", async () => {
		const { restore } = expectExit();
		const get = vi.fn().mockRejectedValue(new ApiError("API error: Not found", 404, new Headers()));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(runProfileTest(["--command", "game", "--build-id", "cand"])).rejects.toThrow(
			"process.exit",
		);
		expect(get).toHaveBeenCalledTimes(1);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining(
				"Could not read the build's pre-run event count (API error: Not found). Aborting before launch",
			),
		);
		expect(loggerModule.warn).not.toHaveBeenCalledWith(
			expect.stringContaining("resuming after an idle period"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("sends a 429 after a cold-resume 503 through the rate-limit retry", async () => {
		vi.useFakeTimers();
		const get = vi
			.fn()
			.mockRejectedValueOnce(new ApiError("API error: HTTP 503", 503, new Headers()))
			.mockRejectedValueOnce(new ApiError("rate limited", 429, new Headers(), { retry_after: 1 }))
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect(outcome).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(4);
		expect(loggerModule.warn).toHaveBeenCalledWith(
			expect.stringContaining("Rate limited (429) reading the pre-run event count"),
		);
		expect(spawn).toHaveBeenCalledOnce();
		vi.useRealTimers();
	});

	it("keeps the rate-limit failure for a non-retryable 429 after a cold-resume 503", async () => {
		vi.useFakeTimers();
		const { restore } = expectExit();
		const get = vi
			.fn()
			.mockRejectedValueOnce(new ApiError("API error: HTTP 503", 503, new Headers()))
			.mockRejectedValue(new ApiError("rate limited", 429, new Headers()));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect((outcome as Error).message).toBe("process.exit");
		expect(get).toHaveBeenCalledTimes(2);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("temporarily unavailable"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
		vi.useRealTimers();
	});

	it("retries the gate comparison through a cold-resume 503 under --skip-wait", async () => {
		vi.useFakeTimers();
		const get = vi
			.fn()
			.mockRejectedValueOnce(new ApiError("API error: HTTP 503", 503, new Headers()))
			.mockResolvedValueOnce(comparison([diff("frame_time", 3)]));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest([
			"--command",
			"game",
			"--build-id",
			"cand",
			"--baseline",
			"base",
			"--threshold",
			"5",
			"--fail-on-regression",
			"--skip-wait",
		]).catch((e: unknown) => e);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect(outcome).toBeUndefined();
		expect(get).toHaveBeenCalledTimes(2);
		expect(loggerModule.warn).toHaveBeenCalledWith(
			expect.stringContaining("resuming after an idle period"),
		);
		expect(loggerModule.success).toHaveBeenCalledWith(
			expect.stringContaining("No performance regression"),
		);
		expect(loggerModule.error).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("exits 1 after the launch once the gate comparison retry budget is spent", async () => {
		vi.useFakeTimers();
		const { restore, spy } = expectExit();
		const get = vi.fn().mockRejectedValue(new ApiError("API error: HTTP 503", 503, new Headers()));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest([
			"--command",
			"game",
			"--build-id",
			"cand",
			"--baseline",
			"base",
			"--fail-on-regression",
			"--skip-wait",
		]).catch((e: unknown) => e);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect((outcome as Error).message).toBe("process.exit");
		expect(spy).toHaveBeenCalledWith(1);
		expect(spawn).toHaveBeenCalledOnce();
		expect(get).toHaveBeenCalledTimes(19);
		expect(loggerModule.error).toHaveBeenCalledWith(
			"API error: HTTP 503 (after retrying for 180s)",
		);
		restore();
		vi.useRealTimers();
	});

	it("exits 1 with the API message and no retry when the gate comparison gets a 404", async () => {
		const { restore, spy } = expectExit();
		const message =
			"API error: One or both build IDs had no perf-bearing events in the selected window. Run 'framedash builds' to list available builds.";
		const get = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested)
			.mockRejectedValue(new ApiError(message, 404, new Headers()));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest([
				"--command",
				"game",
				"--build-id",
				"cand",
				"--baseline",
				"base",
				"--fail-on-regression",
			]),
		).rejects.toThrow("process.exit");
		expect(spy).toHaveBeenCalledWith(1);
		expect(get).toHaveBeenCalledTimes(3);
		expect(loggerModule.error).toHaveBeenCalledWith(message);
		expect(loggerModule.warn).not.toHaveBeenCalledWith(
			expect.stringContaining("resuming after an idle period"),
		);
		restore();
	});

	it("surfaces an ingest poll failure while continuing to a successful ingest", async () => {
		vi.useFakeTimers();
		const get = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockRejectedValueOnce(new Error("503 from ingest"))
			.mockResolvedValueOnce(ingested);
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest(["--command", "game", "--build-id", "cand"]).catch(
			(e: unknown) => e,
		);
		await vi.runAllTimersAsync();
		const outcome = await run;

		expect(outcome).toBeUndefined();
		expect(loggerModule.warn).toHaveBeenCalledWith(
			expect.stringContaining("Ingest poll attempt 1 failed"),
		);
		expect(loggerModule.success).toHaveBeenCalledWith(expect.stringContaining("ingested"));
		vi.useRealTimers();
	});

	it("fails closed when the pre-run snapshot is not an array", async () => {
		const { restore } = expectExit();
		const client = mockClient({ get: vi.fn().mockResolvedValueOnce({ error: "nope" }) });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest(["--command", "game", "--api-key", "k", "--build-id", "cand"]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(expect.stringContaining("unexpected response"));
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("clears stale FRAMEDASH session vars the run does not set", async () => {
		vi.mocked(execFileSync).mockReturnValue("");
		process.env.FRAMEDASH_GIT_BRANCH = "stale-branch";
		const client = mockClient({ get: vi.fn() });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await runProfileTest([
			"--command",
			"game",
			"--api-key",
			"k",
			"--build-id",
			"cand",
			"--skip-wait",
		]);

		const opts = vi.mocked(spawn).mock.calls[0]?.[1] as unknown as
			| { env?: NodeJS.ProcessEnv }
			| undefined;
		expect(opts?.env?.FRAMEDASH_BUILD_ID).toBe("cand");
		// The stale branch from the environment must not leak to the game.
		expect(opts?.env?.FRAMEDASH_GIT_BRANCH).toBeUndefined();
	});

	it("strips an env-derived gate key from the launched game's environment", async () => {
		const client = mockClient({ get: vi.fn() });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);
		process.env.FRAMEDASH_API_KEY = "env_read_key";

		await runProfileTest(["--command", "game", "--build-id", "cand", "--skip-wait"]);

		const opts = vi.mocked(spawn).mock.calls[0]?.[1] as unknown as
			| { env?: NodeJS.ProcessEnv }
			| undefined;
		expect(opts?.env?.FRAMEDASH_API_KEY).toBeUndefined();
		expect(loggerModule.warn).toHaveBeenCalledWith(
			expect.stringContaining("Removed the gate's FRAMEDASH_API_KEY"),
		);
	});

	it("skips the ingest wait with --skip-wait and exits 0 with no baseline", async () => {
		const client = mockClient({ get: vi.fn() });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await runProfileTest(["--command", "game", "--build-id", "cand", "--skip-wait"]);

		expect(client.get).not.toHaveBeenCalled();
		expect(loggerModule.success).toHaveBeenCalledWith(
			expect.stringContaining("Profiling run complete"),
		);
		expect(loggerModule.error).not.toHaveBeenCalled();
	});

	it("runs the perf-diff gate and exits 1 on a regression", async () => {
		const { restore } = expectExit();
		const get = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested)
			.mockResolvedValueOnce(comparison([diff("frame_time", 8)]));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest([
				"--command",
				"game",
				"--build-id",
				"cand",
				"--baseline",
				"base",
				"--fail-on-regression",
			]),
		).rejects.toThrow("process.exit");
		expect(get).toHaveBeenNthCalledWith(3, expect.stringContaining("builds/compare?baseline=base"));
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("Performance regression detected"),
		);
		restore();
	});

	it("warns but exits 0 on a regression without --fail-on-regression", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested)
			.mockResolvedValueOnce(comparison([diff("frame_time", 8)]));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await runProfileTest(["--command", "game", "--build-id", "cand", "--baseline", "base"]);

		expect(loggerModule.warn).toHaveBeenCalledWith(expect.stringContaining("Regression detected"));
		expect(loggerModule.error).not.toHaveBeenCalled();
	});

	it("warns (exit 0) in report-only mode when nothing is comparable", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested)
			.mockResolvedValueOnce(comparison([diff("gpu_time", null)]));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await runProfileTest(["--command", "game", "--build-id", "cand", "--baseline", "base"]);

		expect(loggerModule.warn).toHaveBeenCalledWith(expect.stringContaining("evaluated nothing"));
		expect(loggerModule.error).not.toHaveBeenCalled();
	});

	it("passes the gate when the regression is within the threshold", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(ingested)
			.mockResolvedValueOnce(comparison([diff("frame_time", 3)]));
		const client = mockClient({ get });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await runProfileTest([
			"--command",
			"game",
			"--build-id",
			"cand",
			"--baseline",
			"base",
			"--threshold",
			"5",
			"--fail-on-regression",
		]);

		expect(loggerModule.success).toHaveBeenCalledWith(
			expect.stringContaining("No performance regression"),
		);
	});

	it("rejects an invalid --ingest-timeout before launching", async () => {
		const { restore } = expectExit();
		const client = mockClient();
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		await expect(
			runProfileTest(["--command", "game", "--build-id", "cand", "--ingest-timeout", "0"]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("--ingest-timeout must be a positive number"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("rejects a negative --command-timeout before launching (0 is allowed)", async () => {
		const { restore } = expectExit();
		const client = mockClient();
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		// Use the `=` form: bare `--command-timeout -1` is parsed by parseArgs as an
		// ambiguous option (same as the --limit note in e2e-cli-testing.md).
		await expect(
			runProfileTest(["--command", "game", "--build-id", "cand", "--command-timeout=-1"]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("--command-timeout must be a non-negative number"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});

	it("kills the process tree and fails closed WITHOUT gating on --command-timeout", async () => {
		vi.useFakeTimers();
		const { restore, spy } = expectExit();
		const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
		const child = makeChild({ hang: true, pid: 4321 });
		vi.mocked(spawn).mockReturnValue(child);
		// With --baseline set, a CLEAN run would call the compare API. --skip-wait
		// removes the pre-run snapshot read, so ANY client.get would be the gate
		// compare -- asserting it is never called proves the timeout aborted BEFORE
		// gating (fail-closed), not merely that a no-baseline run does no compare.
		const client = mockClient({ get: vi.fn() });
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		const run = runProfileTest([
			"--command",
			"game",
			"--build-id",
			"cand",
			"--baseline",
			"base",
			"--skip-wait",
			"--command-timeout",
			"1",
		]).catch((err: unknown) => err);

		await vi.advanceTimersByTimeAsync(1000);
		child.emit("exit", null, "SIGKILL");
		const outcome = await run;

		expect(outcome).toBeInstanceOf(Error);
		expect((outcome as Error).message).toBe("process.exit");
		expect(spy).toHaveBeenCalledWith(1);
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("exceeded the --command-timeout"),
		);
		if (process.platform === "win32") {
			expect(spawnSync).toHaveBeenCalledWith(
				"taskkill",
				["/pid", "4321", "/t", "/f"],
				expect.anything(),
			);
		} else {
			expect(killSpy).toHaveBeenCalledWith(-4321, "SIGKILL");
		}
		expect(client.get).not.toHaveBeenCalled();
		killSpy.mockRestore();
		vi.useRealTimers();
		restore();
	});

	it("rejects a blank --command-timeout instead of silently disabling the bound", async () => {
		const { restore } = expectExit();
		const client = mockClient();
		vi.mocked(createClientModule.createClient).mockReturnValue(client);

		// Number("") === 0 would otherwise disable the bound under allowZero.
		await expect(
			runProfileTest(["--command", "game", "--build-id", "cand", "--command-timeout="]),
		).rejects.toThrow("process.exit");
		expect(loggerModule.error).toHaveBeenCalledWith(
			expect.stringContaining("--command-timeout must be a non-negative number"),
		);
		expect(spawn).not.toHaveBeenCalled();
		restore();
	});
});
