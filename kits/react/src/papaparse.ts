import Papa from "papaparse";

export const {
	BAD_DELIMITERS,
	BYTE_ORDER_MARK,
	ChunkStreamer,
	DefaultDelimiter,
	LocalChunkSize,
	NODE_STREAM_INPUT,
	Parser,
	ParserHandle,
	RECORD_SEP,
	RemoteChunkSize,
	UNIT_SEP,
	WORKERS_SUPPORTED,
	parse,
	unparse,
} = Papa as unknown as Record<string, never>;

export default Papa;
