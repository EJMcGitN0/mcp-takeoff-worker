import { ToolError } from "./errors.js";
import type { Logger } from "./log.js";
import { TOOLS, type ToolDeps } from "./tools/index.js";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const SERVER_INFO = { name: "mcp-takeoff-worker", version: "0.1.0" };

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string } };

export const RPC = { PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603 };

const err = (id: JsonRpcRequest["id"], code: number, message: string): JsonRpcResponse => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

function isRequest(v: unknown): v is JsonRpcRequest {
  return typeof v === "object" && v !== null && (v as JsonRpcRequest).jsonrpc === "2.0" && typeof (v as JsonRpcRequest).method === "string";
}

/**
 * Handles one JSON-RPC message. Returns null for notifications (no response expected).
 * Stateless: every request carries everything needed, so any Worker isolate can serve it.
 */
export async function handleRpc(msg: unknown, deps: ToolDeps, logger: Logger): Promise<JsonRpcResponse | null> {
  if (!isRequest(msg)) return err(null, RPC.INVALID_REQUEST, "Invalid JSON-RPC request");
  const isNotification = msg.id === undefined;
  if (isNotification) return null;
  const { id, method, params = {} } = msg;

  switch (method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions:
            "Call extract_line_items with a construction PDF to get takeoff line items, then summarize_takeoff to total them by CSI division.",
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id: id ?? null, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
            name,
            title,
            description,
            inputSchema,
            annotations,
          })),
        },
      };
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) return err(id, RPC.INVALID_PARAMS, `Unknown tool: ${String(params.name)}`);
      const log = logger.child({ tool: tool.name });
      const started = Date.now();
      try {
        const data = await tool.run(params.arguments, deps, log);
        log.log("info", "tool_ok", { ms: Date.now() - started });
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false },
        };
      } catch (e) {
        // Tool failures are results with isError, so the calling model can read them and adjust.
        const safe = e instanceof ToolError ? e : new ToolError("upstream_error", "Unexpected error while running the tool");
        log.log(e instanceof ToolError ? "warn" : "error", "tool_failed", {
          code: safe.code,
          ms: Date.now() - started,
          ...(e instanceof ToolError ? {} : { error: e instanceof Error ? e.message : String(e) }),
        });
        return {
          jsonrpc: "2.0",
          id: id ?? null,
          result: { content: [{ type: "text", text: `${safe.code}: ${safe.message}` }], isError: true },
        };
      }
    }
    default:
      return err(id, RPC.METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}
