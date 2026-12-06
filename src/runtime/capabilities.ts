import type { Bridge } from "./bridge";
import type {
	AskResult,
	AssetInfo,
	CallResult,
	CapabilityName,
	CommentRecord,
	CommentsAddArgs,
	CommentsListArgs,
	DatasetInfo,
	DatasetVersion,
	DbListResult,
	DbRecord,
	Display,
	UserInfo,
} from "./protocol";

/** The read side of data. `src/data` supplies it. Reads use the content link, not the bridge. */
export interface DataReader {
	index(dataset: string): Promise<unknown>;
	rows(dataset: string, query?: unknown): Promise<unknown>;
}

export interface DataCap extends DataReader {
	list(): Promise<DatasetInfo[]>;
	refresh(dataset: string, inputs?: Record<string, string>): Promise<DatasetVersion>;
	append(dataset: string, columns: string[], rows: string[][]): Promise<DatasetVersion>;
}

export interface ConnectorsCap {
	call(
		connection: string,
		operation: string,
		input?: Record<string, unknown>,
		opts?: { display?: Display; saveAs?: string },
	): Promise<CallResult>;
}

export interface DbCap {
	get(collection: string, key: string): Promise<DbRecord | null>;
	put(collection: string, key: string, doc: unknown, ifRevision?: number): Promise<DbRecord>;
	list(collection: string, q?: { after?: string; limit?: number }): Promise<DbListResult>;
	delete(collection: string, key: string): Promise<boolean>;
}

export interface AskCap {
	ask(prompt: string, o?: { data?: unknown; json?: boolean }): Promise<AskResult>;
}

export interface DownloadsCap {
	save(name: string, data: Blob | ArrayBuffer | string, mime?: string): Promise<void>;
}

export interface AssetsCap {
	put(name: string, data: Blob | ArrayBuffer, mime?: string): Promise<string>;
	list(): Promise<AssetInfo[]>;
}

export interface CommentsCap {
	list(q?: CommentsListArgs): Promise<CommentRecord[]>;
	add(c: CommentsAddArgs): Promise<CommentRecord>;
}

export interface UserCap {
	get(): Promise<UserInfo>;
}

export interface Capabilities {
	data: DataCap;
	connectors: ConnectorsCap;
	db: DbCap;
	ask: AskCap;
	downloads: DownloadsCap;
	assets: AssetsCap;
	comments: CommentsCap;
	user: UserCap;
}

export type { CapabilityName };

const noReader: DataReader = {
	index: () => Promise.reject(new Error("the data reader is not loaded")),
	rows: () => Promise.reject(new Error("the data reader is not loaded")),
};

export class BridgeData implements DataCap {
	constructor(
		private readonly bridge: Bridge,
		private readonly reader: DataReader = noReader,
	) {}

	index(dataset: string) {
		return this.reader.index(dataset);
	}

	rows(dataset: string, query?: unknown) {
		return this.reader.rows(dataset, query);
	}

	async list() {
		const r = await this.bridge.request<{ datasets: DatasetInfo[] }>({
			capability: "data",
			method: "list",
		});
		return r.datasets;
	}

	refresh(dataset: string, inputs?: Record<string, string>) {
		return this.bridge.request<DatasetVersion>({
			capability: "data",
			method: "refresh",
			args: { dataset, inputs },
		});
	}

	append(dataset: string, columns: string[], rows: string[][]) {
		return this.bridge.request<DatasetVersion>({
			capability: "data",
			method: "append",
			args: { dataset, columns, rows },
		});
	}
}

export class BridgeConnectors implements ConnectorsCap {
	constructor(private readonly bridge: Bridge) {}

	call(
		connection: string,
		operation: string,
		input?: Record<string, unknown>,
		opts?: { display?: Display; saveAs?: string },
	) {
		return this.bridge.request<CallResult>({
			capability: "connectors",
			method: "call",
			args: { connection, operation, input, save_as: opts?.saveAs, display: opts?.display },
		});
	}
}

export class BridgeDb implements DbCap {
	constructor(private readonly bridge: Bridge) {}

	async get(collection: string, key: string) {
		const r = await this.bridge.request<{ record: DbRecord | null }>({
			capability: "db",
			method: "get",
			args: { collection, key },
		});
		return r.record;
	}

	put(collection: string, key: string, doc: unknown, ifRevision?: number) {
		return this.bridge.request<DbRecord>({
			capability: "db",
			method: "put",
			args: { collection, key, doc, if_revision: ifRevision },
		});
	}

	list(collection: string, q: { after?: string; limit?: number } = {}) {
		return this.bridge.request<DbListResult>({
			capability: "db",
			method: "list",
			args: { collection, ...q },
		});
	}

	async delete(collection: string, key: string) {
		const r = await this.bridge.request<{ deleted: boolean }>({
			capability: "db",
			method: "delete",
			args: { collection, key },
		});
		return r.deleted;
	}
}

export class BridgeAsk implements AskCap {
	constructor(private readonly bridge: Bridge) {}

	ask(prompt: string, o: { data?: unknown; json?: boolean } = {}) {
		return this.bridge.request<AskResult>({
			capability: "ask",
			method: "ask",
			args: { prompt, data: o.data, format: o.json ? "json" : "text" },
		});
	}
}

export class BridgeDownloads implements DownloadsCap {
	constructor(private readonly bridge: Bridge) {}

	async save(name: string, data: Blob | ArrayBuffer | string, mime = "application/octet-stream") {
		const bytes =
			typeof data === "string"
				? new TextEncoder().encode(data)
				: new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
		await this.bridge.request({
			capability: "downloads",
			method: "save",
			args: { name, mime, content_base64: toBase64(bytes) },
		});
	}
}

export class BridgeAssets implements AssetsCap {
	constructor(private readonly bridge: Bridge) {}

	async put(name: string, data: Blob | ArrayBuffer, mime = "application/octet-stream") {
		const bytes = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
		const r = await this.bridge.request<{ path: string }>({
			capability: "assets",
			method: "put",
			args: { name, mime, content_base64: toBase64(bytes) },
		});
		return r.path;
	}

	async list() {
		const r = await this.bridge.request<{ assets: AssetInfo[] }>({
			capability: "assets",
			method: "list",
		});
		return r.assets;
	}
}

export class BridgeComments implements CommentsCap {
	constructor(private readonly bridge: Bridge) {}

	async list(q: CommentsListArgs = {}) {
		const r = await this.bridge.request<{ comments: CommentRecord[] }>({
			capability: "comments",
			method: "list",
			args: q,
		});
		return r.comments;
	}

	add(c: CommentsAddArgs) {
		return this.bridge.request<CommentRecord>({
			capability: "comments",
			method: "add",
			args: c,
		});
	}
}

export class BridgeUser implements UserCap {
	constructor(private readonly bridge: Bridge) {}

	get() {
		return this.bridge.request<UserInfo>({ capability: "user", method: "get" });
	}
}

function toBase64(bytes: Uint8Array): string {
	let bin = "";
	for (let i = 0; i < bytes.length; i += 0x8000) {
		bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(bin);
}
