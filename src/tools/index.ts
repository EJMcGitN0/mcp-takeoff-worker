import { z } from "zod";
import { ToolError } from "../errors.js";
import type { Logger } from "../log.js";
import { ExtractInputSchema, SummarizeInputSchema, type ExtractInput, type Takeoff } from "../schema.js";
import { summarizeTakeoff } from "../summarize.js";

export interface ToolDeps {
  extract(input: ExtractInput, logger: Logger): Promise<Takeoff>;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
  run(args: unknown, deps: ToolDeps, logger: Logger): Promise<unknown>;
}

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const r = schema.safeParse(args ?? {});
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    throw new ToolError("invalid_input", msg);
  }
  return r.data;
}

export const TOOLS: ToolDefinition[] = [
  {
    name: "extract_line_items",
    title: "Extract takeoff line items from a construction PDF",
    description:
      "Reads a construction PDF (drawings, specs, schedules or a bid form) and returns structured takeoff line items " +
      "with quantity, unit, CSI division, spec section, location, source page and a confidence level. " +
      "Quantities are only reported when written or directly countable; otherwise quantity is null. " +
      "Pass either an https pdf_url or pdf_base64. Use trade to narrow large documents.",
    inputSchema: {
      type: "object",
      properties: {
        pdf_url: { type: "string", description: "https URL of the PDF" },
        pdf_base64: { type: "string", description: "The PDF bytes, base64-encoded" },
        trade: { type: "string", description: "Optional scope filter, e.g. 'drywall' or 'Division 08 openings'" },
        instructions: { type: "string", description: "Optional extra guidance for the extraction" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    async run(args, deps, logger) {
      return deps.extract(parseArgs(ExtractInputSchema, args), logger);
    },
  },
  {
    name: "summarize_takeoff",
    title: "Total line items by CSI division",
    description:
      "Rolls up line items (as returned by extract_line_items) into totals per CSI division and unit, and counts " +
      "items that have no quantity or low confidence. Deterministic; no model call.",
    inputSchema: {
      type: "object",
      properties: { line_items: { type: "array", items: { type: "object" } } },
      required: ["line_items"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    async run(args) {
      return { divisions: summarizeTakeoff(parseArgs(SummarizeInputSchema, args).line_items) };
    },
  },
];
