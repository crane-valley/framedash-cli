import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapCapture, mapCaptureCommand } from "../commands/map-capture.js";

const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

let tempDir: string;

function validSidecar(imagePath = "test.png", capturedAt?: string) {
	return JSON.stringify({
		version: "1.0",
		map_id: "test_map",
		image_path: imagePath,
		captured_at: capturedAt,
		image_dimensions: { width: 512, height: 512 },
		world_bounds: {
			min: { x: 0, y: 0, z: 0 },
			max: { x: 100, y: 100, z: 10 },
		},
	});
}

const TINY_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
	"base64",
);

import type { UploadCredential } from "../lib/uploader.js";

const defaultOpts = {
	inputDir: undefined as string | undefined,
	upload: false,
	dryRun: false,
	credential: undefined as UploadCredential | undefined,
	projectId: undefined as string | undefined,
	baseUrl: undefined as string | undefined,
	metadataPattern: undefined as string | undefined,
};

beforeEach(async () => {
	vi.clearAllMocks();
	tempDir = await mkdtemp(join(tmpdir(), "framedash-test-"));
});

afterEach(async () => {
	await rm(tempDir, { recursive: true, force: true });
});

describe("mapCapture", () => {
	it("documents version 1.1 up_axis in command help", async () => {
		await mapCaptureCommand(["--help"]);
		const help = stdoutWrite.mock.calls.map(([text]) => String(text)).join("");
		expect(help).toContain('"version": "1.1"');
		expect(help).toContain("up_axis");
		expect(help).toContain("X/Z");
	});

	it("returns failure when --input-dir is missing", async () => {
		const result = await mapCapture({ ...defaultOpts });
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("--input-dir is required"));
	});

	it("returns failure when input directory does not exist", async () => {
		const result = await mapCapture({
			...defaultOpts,
			inputDir: join(tempDir, "nonexistent"),
		});
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("Input directory not found"));
	});

	it("returns failure when no JSON files found", async () => {
		const result = await mapCapture({ ...defaultOpts, inputDir: tempDir });
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(
			expect.stringContaining("No JSON metadata files found"),
		);
	});

	it("returns failure when --upload is set but no credential is available", async () => {
		await writeFile(join(tempDir, "map.json"), validSidecar());
		await writeFile(join(tempDir, "test.png"), TINY_PNG);

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			upload: true,
			projectId: "proj-1",
		});
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("--api-key"));
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("framedash login"));
	});

	it("returns failure when --upload is set but --project-id is missing", async () => {
		await writeFile(join(tempDir, "map.json"), validSidecar());
		await writeFile(join(tempDir, "test.png"), TINY_PNG);

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			upload: true,
			credential: { kind: "api-key", apiKey: "fd_admin_test" },
		});
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("--project-id"));
	});

	it("validates and reports in --dry-run mode", async () => {
		await writeFile(join(tempDir, "map.json"), validSidecar());
		await writeFile(join(tempDir, "test.png"), TINY_PNG);

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
		});
		expect(result).toEqual({ ok: true, successCount: 1, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("map_id=test_map"));
		expect(stdoutWrite).toHaveBeenCalledWith(expect.stringContaining("1 succeeded, 0 failed"));
	});

	it.each([
		["2026-02-15T10:30:00+00:00", [], "map_id=test_map"],
		["2026-02-15T10:30:00+24:00", [[1]], "captured_at"],
	])("uses captured_at validation in --dry-run (%s)", async (timestamp, exitCalls, message) => {
		await writeFile(join(tempDir, "map.capture.json"), validSidecar("test.png", timestamp));
		await writeFile(join(tempDir, "test.png"), TINY_PNG);
		const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
		try {
			await mapCaptureCommand([
				"--input-dir",
				tempDir,
				"--dry-run",
				"--metadata-pattern",
				"*.capture.json",
			]);
			expect(exit.mock.calls).toEqual(exitCalls);
			expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("map.capture.json:"));
			expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining(message));
		} finally {
			exit.mockRestore();
		}
	});

	it("reports invalid JSON gracefully", async () => {
		await writeFile(join(tempDir, "bad.json"), "not json {{{");

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
		});
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 1 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("Invalid JSON"));
	});

	it("reports invalid metadata schema", async () => {
		await writeFile(join(tempDir, "bad.json"), JSON.stringify({ version: "2.0" }));

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
		});
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 1 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("Invalid metadata"));
	});

	it("reports missing image file", async () => {
		await writeFile(join(tempDir, "map.json"), validSidecar("missing.png"));

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
		});
		expect(result).toEqual({ ok: false, successCount: 0, errorCount: 1 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("Image not found"));
	});

	it("handles multiple files with mixed success", async () => {
		await writeFile(join(tempDir, "good.json"), validSidecar());
		await writeFile(join(tempDir, "test.png"), TINY_PNG);
		await writeFile(join(tempDir, "bad.json"), JSON.stringify({ version: "2.0" }));

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
		});
		expect(result).toEqual({ ok: false, successCount: 1, errorCount: 1 });
		expect(stdoutWrite).toHaveBeenCalledWith(expect.stringContaining("1 succeeded, 1 failed"));
	});

	it("filters unrelated JSON files with --metadata-pattern", async () => {
		await writeFile(join(tempDir, "level.capture.json"), validSidecar());
		await writeFile(join(tempDir, "package.json"), JSON.stringify({ private: true }));
		await writeFile(join(tempDir, "test.png"), TINY_PNG);

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
			metadataPattern: "*.capture.json",
		});

		expect(result).toEqual({ ok: true, successCount: 1, errorCount: 0 });
		expect(stderrWrite).not.toHaveBeenCalledWith(expect.stringContaining("package.json"));
	});

	it("explains how to isolate metadata when unrelated JSON fails validation", async () => {
		await writeFile(join(tempDir, "package.json"), JSON.stringify({ private: true }));

		await mapCapture({ ...defaultOpts, inputDir: tempDir, dryRun: true });

		expect(stderrWrite).toHaveBeenCalledWith(
			expect.stringContaining("--metadata-pattern '*.capture.json'"),
		);
	});

	it("validates without uploading when neither --upload nor --dry-run", async () => {
		await writeFile(join(tempDir, "map.json"), validSidecar());
		await writeFile(join(tempDir, "test.png"), TINY_PNG);

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
		});
		expect(result).toEqual({ ok: true, successCount: 1, errorCount: 0 });
		expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("Valid"));
		expect(stdoutWrite).toHaveBeenCalledWith(expect.stringContaining("1 succeeded, 0 failed"));
	});

	it("resolves image_path relative to input dir", async () => {
		await mkdir(join(tempDir, "images"));
		await writeFile(join(tempDir, "images", "map.png"), TINY_PNG);
		await writeFile(join(tempDir, "map.json"), validSidecar("images/map.png"));

		const result = await mapCapture({
			...defaultOpts,
			inputDir: tempDir,
			dryRun: true,
		});
		expect(result).toEqual({ ok: true, successCount: 1, errorCount: 0 });
		expect(stdoutWrite).toHaveBeenCalledWith(expect.stringContaining("1 succeeded, 0 failed"));
	});
});

describe("mapCaptureCommand base URL", () => {
	async function uploadedOrigin(args: string[]): Promise<string> {
		await writeFile(join(tempDir, "map.json"), validSidecar());
		await writeFile(join(tempDir, "test.png"), TINY_PNG);
		vi.stubEnv("FRAMEDASH_API_KEY", "fd_map_capture_fixture");
		vi.stubEnv("FRAMEDASH_PROJECT_ID", "00000000-0000-4000-8000-000000000000");
		const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 500 }));
		vi.stubGlobal("fetch", fetchMock);
		const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
		try {
			await mapCaptureCommand(["--input-dir", tempDir, "--upload", ...args]);
			return new URL(String(fetchMock.mock.calls[0]?.[0])).origin;
		} finally {
			exit.mockRestore();
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
	}

	it("uses FRAMEDASH_BASE_URL when the flag is absent", async () => {
		vi.stubEnv("FRAMEDASH_BASE_URL", "https://analytics.example.test");
		expect(await uploadedOrigin([])).toBe("https://analytics.example.test");
	});

	it("prefers --base-url over FRAMEDASH_BASE_URL", async () => {
		vi.stubEnv("FRAMEDASH_BASE_URL", "https://analytics.example.test");
		expect(await uploadedOrigin(["--base-url", "https://flag.example.test"])).toBe(
			"https://flag.example.test",
		);
	});

	it("still defaults to the hosted service", async () => {
		vi.stubEnv("FRAMEDASH_BASE_URL", "");
		expect(await uploadedOrigin([])).toBe("https://app.framedash.dev");
	});
});
