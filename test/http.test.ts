import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { handleRequest, tokenMatches } from "../src/index.js";
import type { ToolDeps } from "../src/tools/index.js";
import { SAMPLE_TAKEOFF, silentLogger } from "./helpers.js";

const env: Env = { ANTHROPIC_API_KEY: "test", MCP_AUTH_TOKEN: "s3cret-token" };
const deps: ToolDeps = { extract: async () => SAMPLE_TAKEOFF };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  handleRequest(
    new Request("https://takeoff.example.workers.dev/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer s3cret-token", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
    deps,
    silentLogger().logger,
  );

describe("HTTP transport", () => {
  it("serves health without auth", async () => {
    const res = await handleRequest(new Request("https://x.dev/health"), env, deps, silentLogger().logger);
    expect(res.status).toBe(200);
  });

  it("requires the bearer token", async () => {
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "" })).status).toBe(401);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
  });

  it("fails closed when no token is configured", async () => {
    expect(await tokenMatches("", "")).toBe(false);
  });

  it("rejects cross-origin browser calls", async () => {
    const res = await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("answers JSON-RPC and acknowledges notifications with 202", async () => {
    const res = await post({ jsonrpc: "2.0", id: 7, method: "tools/list" });
    expect(((await res.json()) as any).id).toBe(7);
    const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
  });

  it("returns JSON-RPC errors for bad JSON and batches", async () => {
    expect(((await (await post("{not json")).json()) as any).error.code).toBe(-32700);
    expect((await post([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
  });

  it("only accepts POST on /mcp", async () => {
    const res = await handleRequest(new Request("https://x.dev/mcp", { method: "GET" }), env, deps, silentLogger().logger);
    expect(res.status).toBe(405);
  });
});
