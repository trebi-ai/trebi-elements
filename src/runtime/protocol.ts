// The wire format of trebi-artifact/1. The fixtures in contract/ own it.

export const PROTOCOL = "trebi-artifact/1";

export const CAPABILITY_NAMES = [
	"data",
	"connectors",
	"db",
	"ask",
	"downloads",
	"assets",
	"comments",
	"user",
] as const;
export type CapabilityName = (typeof CAPABILITY_NAMES)[number];

export const ERROR_CODES = [
	"not_declared",
	"pending_access",
	"not_allowed",
	"denied",
	"confirm_required",
	"operation_off",
	"rate_limited",
	"held",
	"refused",
	"invalid",
	"operation_failed",
	"unavailable",
	"unauthorized",
	"too_large",
	"conflict",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorBody {
	code: string;
	message: string;
	details?: Record<string, unknown>;
}

// Frames

export interface HelloFrame {
	v: typeof PROTOCOL;
	type: "hello";
	runtime: string;
}

export interface ReadyFrame {
	v: typeof PROTOCOL;
	type: "ready";
	artifact: { id: string; version: number; title: string; type: string };
	capabilities: CapabilityName[];
	viewer: { kind: string; id: string };
	params?: Record<string, string>;
}

export interface RequestFrame {
	v: typeof PROTOCOL;
	type: "request";
	id: string;
	capability: CapabilityName;
	method: string;
	args?: unknown;
}

export interface ResponseFrame {
	v: typeof PROTOCOL;
	type: "response";
	id: string;
	result: unknown;
}

export interface ErrorFrame {
	v: typeof PROTOCOL;
	type: "error";
	id: string;
	error: ErrorBody;
}

export interface EventFrame {
	v: typeof PROTOCOL;
	type: "event";
	name: string;
	data?: unknown;
}

export interface CancelFrame {
	v: typeof PROTOCOL;
	type: "cancel";
	id: string;
}

/** A frame that the host sends to the page. */
export type Inbound = ReadyFrame | ResponseFrame | ErrorFrame | EventFrame;

// Events

export interface HostEventData {
	"dataset.changed": { dataset: string; version: number };
	"access.changed": undefined;
	theme: { mode: "light" | "dark" };
	params: Record<string, string>;
	/** Asks the page for an image of each block. `blocks` limits it to those ids. */
	snapshot: { request: string; blocks?: string[] };
	"comments.changed": undefined;
	/** The canvas viewer starts Play at this board, or moves Play to it. No board: the first board. */
	"canvas.play": { board?: string };
	/** The canvas viewer ends Play. */
	"canvas.stop": undefined;
}
export type HostEventName = keyof HostEventData;

export interface PageEventData {
	"page.error": { message: string; stack?: string };
	/** The page drew its first view. It comes once for each load. */
	"page.ready": undefined;
	/** The canvas viewer shows this board in Play. */
	"canvas.open": { board: string };
	/** Play ended. board.js also sends it to the viewer on an Escape that the board does not handle. */
	"canvas.close": undefined;
	/** Only board.js sends it, to the viewer: a click on a link to an .html file of the same origin. */
	"canvas.link": { href: string };
	/** Only board.js sends it, to the viewer: an arrow key that the board does not handle. */
	"canvas.step": { by: 1 | -1 };
	/** A click on a comment anchor (`comment`) or on a block (`block`). */
	"comment.focus": { comment?: string; block?: string };
	"snapshot.result": { request: string; images: Record<string, BlockImage> };
}
export type PageEventName = keyof PageEventData;

export type ThemeEvent = HostEventData["theme"];

// Methods: arguments and results

export interface Display {
	subject?: string;
	before?: string;
}

export interface ConnectorsCallArgs {
	connection: string;
	operation: string;
	input?: Record<string, unknown>;
	save_as?: string;
	display?: Display;
}

export interface CallResult {
	format: string;
	output?: unknown;
	text?: string;
	rows?: { columns: string[]; values: string[][] };
	took_ms: number;
}

export interface DeclaredOp {
	connection: string;
	operation: string;
	label: string;
	write: boolean;
	access: "pending" | "allowed" | "denied";
	gate: "on" | "ask" | "off";
}

export interface DbRecord {
	collection: string;
	key: string;
	doc: unknown;
	revision: number;
	updated_at: string;
}

export interface DbKeyArgs {
	collection: string;
	key: string;
}
export interface DbPutArgs extends DbKeyArgs {
	doc: unknown;
	if_revision?: number;
}
export interface DbListArgs {
	collection: string;
	after?: string;
	limit?: number;
}
export interface DbListResult {
	items: DbRecord[];
	next_after?: string;
}

export interface AskArgs {
	prompt: string;
	data?: unknown;
	format?: "text" | "json";
}
export interface AskResult {
	text?: string;
	json?: unknown;
	took_ms: number;
}

export interface DatasetInfo {
	name: string;
	version: number;
	rows: number;
	bytes: number;
	files: number;
	as_of: string | null;
	error?: string;
	source?: string;
	refresh?: string;
	writable: boolean;
}

export interface DatasetVersion {
	artifact_id: string;
	name: string;
	version: number;
	reason: string;
	actor?: string;
	inputs?: Record<string, string>;
	rows: number;
	bytes: number;
	warnings?: string[];
	error?: string;
	took_ms: number;
	created_at: string;
}

export interface DataRefreshArgs {
	dataset: string;
	inputs?: Record<string, string>;
}
export interface DataAppendArgs {
	dataset: string;
	columns: string[];
	rows: string[][];
}

/** The image of one block. `png` is base64. */
export interface BlockImage {
	png?: string;
	svg?: string;
}

/** A text-quote selector. `block` alone is the whole block. */
export interface Anchor {
	block?: string;
	quote?: string;
	prefix?: string;
	suffix?: string;
}

export type CommentState = "open" | "sent" | "resolved";

export interface CommentRecord {
	id: string;
	artifact_id: string;
	version: number;
	parent_id?: string;
	anchor: Anchor;
	text: string;
	author_kind: string;
	author: string;
	state: CommentState;
	orphaned?: boolean;
	conversation_id?: string;
	revision: number;
	created_at: string;
	updated_at: string;
}

export interface CommentsListArgs {
	version?: number;
	state?: CommentState;
}
export interface CommentsAddArgs {
	anchor: Anchor;
	text: string;
	parent_id?: string;
	send?: boolean;
}

export interface AssetInfo {
	path: string;
	name: string;
	mime: string;
	bytes: number;
}
export interface AssetsPutArgs {
	name: string;
	mime: string;
	content_base64: string;
}

export interface UserInfo {
	name: string;
	role: "owner" | "viewer";
}

export interface DownloadsSaveArgs {
	name: string;
	mime: string;
	content_base64: string;
}

/** The capability, the method and the args of one request. */
export type CallRequest =
	| { capability: "connectors"; method: "call"; args: ConnectorsCallArgs }
	| { capability: "connectors"; method: "list" }
	| { capability: "db"; method: "get"; args: DbKeyArgs }
	| { capability: "db"; method: "put"; args: DbPutArgs }
	| { capability: "db"; method: "list"; args: DbListArgs }
	| { capability: "db"; method: "delete"; args: DbKeyArgs }
	| { capability: "ask"; method: "ask"; args: AskArgs }
	| { capability: "data"; method: "list" }
	| { capability: "data"; method: "refresh"; args: DataRefreshArgs }
	| { capability: "data"; method: "append"; args: DataAppendArgs }
	| { capability: "downloads"; method: "save"; args: DownloadsSaveArgs }
	| { capability: "assets"; method: "put"; args: AssetsPutArgs }
	| { capability: "assets"; method: "list" }
	| { capability: "comments"; method: "list"; args: CommentsListArgs }
	| { capability: "comments"; method: "add"; args: CommentsAddArgs }
	| { capability: "user"; method: "get" };

// Encode

export function encodeHello(runtime: string): HelloFrame {
	return { v: PROTOCOL, type: "hello", runtime };
}

export function encode(req: CallRequest, id: string): RequestFrame {
	const frame: RequestFrame = {
		v: PROTOCOL,
		type: "request",
		id,
		capability: req.capability,
		method: req.method,
	};
	if ("args" in req) frame.args = req.args;
	return frame;
}

export function encodeCancel(id: string): CancelFrame {
	return { v: PROTOCOL, type: "cancel", id };
}

export function encodeEvent<N extends PageEventName>(name: N, data: PageEventData[N]): EventFrame {
	return { v: PROTOCOL, type: "event", name, data };
}

// Decode

function isRecord(x: unknown): x is Record<string, unknown> {
	return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** Returns null for a foreign protocol, an unknown type, or a malformed frame. */
export function decode(msg: unknown): Inbound | null {
	if (!isRecord(msg) || msg.v !== PROTOCOL) return null;
	switch (msg.type) {
		case "ready":
			return isRecord(msg.artifact) && Array.isArray(msg.capabilities)
				? (msg as unknown as ReadyFrame)
				: null;
		case "response":
			return typeof msg.id === "string" ? (msg as unknown as ResponseFrame) : null;
		case "error":
			return typeof msg.id === "string" &&
				isRecord(msg.error) &&
				typeof msg.error.code === "string" &&
				typeof msg.error.message === "string"
				? (msg as unknown as ErrorFrame)
				: null;
		case "event":
			return typeof msg.name === "string" ? (msg as unknown as EventFrame) : null;
		default:
			return null;
	}
}
