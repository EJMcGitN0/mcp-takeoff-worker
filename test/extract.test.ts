import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { extractLineItems, type ClaudeClient } from "../src/extract.js";
import { SAMPLE_TAKEOFF, silentLogger } from "./helpers.js";

function fakeClient(impl: (params: any) => Promise<any>): { client: ClaudeClient; parse: ReturnType<typeof vi.fn> } {
  const parse = vi.fn(impl);
  return { client: { beta: { messages: { parse } } } as unknown as ClaudeClient, parse };
}

const ok = (overrides: Record<string, unknown> = {}) => ({
  model: "claude-opus-5-5",
  stop_reason: "end_turn",
  usage: { input_tokens: 1000, output_tokens: 200 },
  parsed_output: SAMPLE_TAKEOFF,
  ...overrides,
});

const opts = () => ({ model: "claude-opus-5-5", logger: silentLogger().logger });

describe("extractLineItems", () => {
  it("sends the PDF as a document block with structured output and fallbacks", async () => {
    const { client, parse } = fakeClient(async () => ok());
    const result = await extractLineItems(client, "JVBERi0=", { ...opts(), trade: "drywall" });
    expect(result).toEqual(SAMPLE_TAKEOFF);

    const params = parse.mock.calls[0]![0];
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.fallbacks).toBe("default");
    expect(params.output_config.format).toBeDefined();
    const [doc, text] = params.messages[0].content;
    expect(doc.source).toEqual({ type: "base64", media_type: "application/pdf", data: "JVBERi0=" });
    expect(text.text).toContain("drywall");
  });

  it.each([
    [{ stop_reason: "refusal" }, "refused"],
    [{ stop_reason: "max_tokens" }, "incomplete"],
    [{ parsed_output: null }, "upstream_error"],
  ])("maps %o to %s", async (override, expected) => {
    const { client } = fakeClient(async () => ok(override));
    await expect(extractLineItems(client, "JVBERi0=", opts())).rejects.toMatchObject({ code: expected });
  });

  it("turns API errors into safe tool errors and logs the status", async () => {
    const { logger, lines } = silentLogger();
    const apiErr = Anthropic.APIError.generate(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "Overloaded", new Headers());
    const { client } = fakeClient(async () => { throw apiErr; });
    await expect(extractLineItems(client, "JVBERi0=", { model: "m", logger })).rejects.toMatchObject({ code: "upstream_error" });
    expect(lines.find((l) => l.msg === "claude_api_error")?.status).toBe(529);
  });

  it("never logs the document", async () => {
    const { logger, lines } = silentLogger();
    const { client } = fakeClient(async () => ok());
    await extractLineItems(client, "SECRETPDFBYTES", { model: "m", logger });
    expect(JSON.stringify(lines)).not.toContain("SECRETPDFBYTES");
  });
});
