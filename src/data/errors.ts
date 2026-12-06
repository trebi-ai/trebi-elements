/** A read failed. The message is the text of the daemon when the daemon sent one. */
export class ReadError extends Error {
	readonly code: "http" | "schema" | "decode" | "sql";
	readonly status?: number;

	constructor(code: ReadError["code"], message: string, status?: number) {
		super(message);
		this.name = "ReadError";
		this.code = code;
		this.status = status;
	}
}

/** An expression has a fault. `at` is the position of the first bad character. */
export class ExprError extends Error {
	readonly at: number;

	constructor(message: string, at: number) {
		super(`${message} at ${at}`);
		this.name = "ExprError";
		this.at = at;
	}
}
