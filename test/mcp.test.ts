import { describe, expect, it, vi } from "vitest";
import { ToolError } from "../src/errors.js";
import { handleRpc, RPC, SUPPORTED_PROTOCOL_VERSIONS } from "../src/mcp.js";
import type { ToolDeps } from "../src/tools/index.js";
import { SAMPLE_TAKEOFF, silentLogger } from "./helpers.js";

const deps = (extract: ToolDeps["extract"] = async () => SAMPLE_TAKEOFF): ToolDeps => ({ extract });
const call = (method: string, params?: Record<string, unknown>, d = deps()) =>
  handleRpc({ jsonrpc: "2.0", id: 1, method, params }, d, silentLogger().logger);

describe("MCP protocol", () => {
  it("negotiates a supported protocol version", async () => {
    const res: any = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(res.result.protocolVersion).toBe("2025-06-18");
    expect(res.result.capabilities.tools).toBeDefined();
  });

  it("falls back to the latest version for an unknown one", async () => {
    const res: any = await call("initialize", { protocolVersion: "1999-01-01" });
    expect(res.result.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0]);
  });

  it("returns no response for notifications", async () => {
    const res = await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, deps(), silentLogger().logger);
    expect(res).toBeNull();
  });

  it("lists both tools with schemas", async () => {
    const res: any = await call("tools/list");
    expect(res.result.tools.map((t: any) => t.name)).toEqual(["extract_line_items", "summarize_takeoff"]);
    for (const t of res.result.tools) expect(t.inputSchema.type).toBe("object");
  });

  it("rejects malformed messages and unknown methods", async () => {
    const bad: any = await handleRpc({ hello: "world" }, deps(), silentLogger().logger);
    expect(bad.error.code).toBe(RPC.INVALID_REQUEST);
    const unknown: any = await call("resources/list");
    expect(unknown.error.code).toBe(RPC.METHOD_NOT_FOUND);
    const noTool: any = await call("tools/call", { name: "nope", arguments: {} });
    expect(noTool.error.code).toBe(RPC.INVALID_PARAMS);
  });
});

describe("extract_line_items tool", () => {
  it("returns structured content from the extractor", async () => {
    const extract = vi.fn(async () => SAMPLE_TAKEOFF);
    const res: any = await call("tools/call", { name: "extract_line_items", arguments: { pdf_url: "https://example.com/a.pdf", trade: "doors" } }, deps(extract));
    expect(res.result.isError).toBe(false);
    expect(res.result.structuredContent.line_items).toHaveLength(4);
    expect(JSON.parse(res.result.content[0].text).document_title).toBe("Door Schedule A-601");
    expect(extract).toHaveBeenCalledWith(expect.objectContaining({ trade: "doors" }), expect.anything());
  });

  it("requires exactly one PDF source", async () => {
    const extract = vi.fn();
    const none: any = await call("tools/call", { name: "extract_line_items", arguments: {} }, deps(extract));
    const both: any = await call("tools/call", { name: "extract_line_items", arguments: { pdf_url: "https://a.com/x.pdf", pdf_base64: "JVBERi0=" } }, deps(extract));
    expect(none.result.isError).toBe(true);
    expect(both.result.isError).toBe(true);
    expect(none.result.content[0].text).toMatch(/^invalid_input/);
    expect(extract).not.toHaveBeenCalled();
  });

  it("rejects unknown arguments", async () => {
    const res: any = await call("tools/call", { name: "extract_line_items", arguments: { pdf_url: "https://a.com/x.pdf", model: "other" } });
    expect(res.result.isError).toBe(true);
  });

  it("passes ToolError messages through and hides unexpected errors", async () => {
    const known: any = await call("tools/call", { name: "extract_line_items", arguments: { pdf_url: "https://a.com/x.pdf" } }, deps(async () => {
      throw new ToolError("refused", "The model declined");
    }));
    expect(known.result.content[0].text).toBe("refused: The model declined");

    const { logger, lines } = silentLogger();
    const hidden: any = await handleRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "extract_line_items", arguments: { pdf_url: "https://a.com/x.pdf" } } },
      deps(async () => { throw new Error("secret internal detail"); }),
      logger,
    );
    expect(hidden.result.isError).toBe(true);
    expect(hidden.result.content[0].text).not.toContain("secret");
    expect(lines.some((l) => l.level === "error" && l.msg === "tool_failed")).toBe(true);
  });
});

describe("summarize_takeoff tool", () => {
  it("totals by division and unit", async () => {
    const res: any = await call("tools/call", { name: "summarize_takeoff", arguments: { line_items: SAMPLE_TAKEOFF.line_items } });
    expect(res.result.structuredContent.divisions).toEqual([
      { csi_division: "08", item_count: 2, totals: { EA: 24 }, items_without_quantity: 0, low_confidence: 0 },
      { csi_division: "09", item_count: 2, totals: { SF: 1450.5 }, items_without_quantity: 1, low_confidence: 1 },
    ]);
  });
});
