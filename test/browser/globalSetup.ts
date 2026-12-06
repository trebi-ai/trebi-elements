import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { buildPacks, startPackServer } from "../helpers/packServer";

declare module "vitest" {
	export interface ProvidedContext {
		packServer: string;
	}
}

// Builds the packs once and serves them to the browser tests.
export default async function setup({ provide }: TestProject) {
	const dir = mkdtempSync(path.join(tmpdir(), "trebi-pack-"));
	buildPacks(dir);
	const server = await startPackServer(dir);
	provide("packServer", server.origin);
	return async () => {
		await server.close();
		rmSync(dir, { recursive: true, force: true });
	};
}
