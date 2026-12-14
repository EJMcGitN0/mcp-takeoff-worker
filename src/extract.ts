import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ToolError } from "./errors.js";
import type { Logger } from "./log.js";
import { TakeoffSchema, type Takeoff } from "./schema.js";

export const SYSTEM_PROMPT = `You are a construction estimator doing a quantity takeoff.
Read the attached document (drawings, specifications, schedules or a bid form) and list the line items an estimator would price.

Rules:
- Only report quantities that are written in the document or can be counted directly from it (for example, doors in a door schedule). Never estimate a quantity from a drawing without a stated scale; use null instead and say why in notes.
- Keep the document's own wording in descriptions and spec references.
- Give each item the 1-based page it came from.
- Put any assumption you made in "assumptions", and unreadable pages, missing scales or numbers that disagree in "warnings".
- If the document has no priceable items, return an empty line_items list and explain in warnings.`;

export interface ExtractOptions {
  model: string;
  trade?: string;
  instructions?: string;
  logger: Logger;
}

/** The subset of the SDK client this module uses; lets tests pass a fake. */
export type ClaudeClient = Pick<Anthropic, "beta">;

export function createClaudeClient(apiKey: string): ClaudeClient {
  // The SDK retries 408/409/429/5xx and connection errors with backoff.
  return new Anthropic({ apiKey, maxRetries: 3, timeout: 120_000 });
}

export async function extractLineItems(client: ClaudeClient, pdfBase64: string, opts: ExtractOptions): Promise<Takeoff> {
  const focus = [
    opts.trade ? `Only include items for this trade or scope: ${opts.trade}.` : "Include all trades.",
    opts.instructions ? `Additional instructions from the estimator:\n${opts.instructions}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const started = Date.now();
  let response;
  try {
    response = await client.beta.messages.parse({
      model: opts.model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(TakeoffSchema) },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 } },
            { type: "text", text: focus },
          ],
        },
      ],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      opts.logger.log("error", "claude_api_error", { status: err.status, type: err.name, ms: Date.now() - started });
      if (err.status === 400) throw new ToolError("invalid_input", "Claude could not read this PDF (it may be too large or encrypted)");
      throw new ToolError("upstream_error", "The extraction service is unavailable; try again shortly");
    }
    throw err;
  }

  opts.logger.log("info", "claude_response", {
    model: response.model,
    stop_reason: response.stop_reason,
    input_tokens: response.usage.input_tokens,
    output_tokens: response.usage.output_tokens,
    ms: Date.now() - started,
  });

  if (response.stop_reason === "refusal") throw new ToolError("refused", "The model declined to process this document");
  if (response.stop_reason === "max_tokens") {
    throw new ToolError("incomplete", "The document produced too many items for one call; narrow it with the trade parameter");
  }
  if (!response.parsed_output) throw new ToolError("upstream_error", "The model returned output that did not match the schema");
  return response.parsed_output;
}
