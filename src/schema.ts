import { z } from "zod";

/** Units an estimator actually uses. "other" keeps odd units from failing validation. */
export const UNITS = ["EA", "LF", "SF", "SY", "CY", "LS", "TON", "LB", "GAL", "HR", "other"] as const;

export const LineItemSchema = z.object({
  description: z.string().describe("What is being counted or measured, in the estimator's words"),
  quantity: z.number().nullable().describe("Numeric quantity if stated or directly countable, else null"),
  unit: z.enum(UNITS).describe("Unit of measure"),
  unit_other: z.string().nullable().describe("The unit as written when unit is 'other', else null"),
  csi_division: z.string().nullable().describe("Two-digit MasterFormat division, e.g. '09' for finishes, if clear"),
  spec_section: z.string().nullable().describe("Spec section reference as written, e.g. '09 21 16'"),
  location: z.string().nullable().describe("Room, level, grid line or area, if stated"),
  source_page: z.number().int().nullable().describe("1-based PDF page the item came from"),
  confidence: z.enum(["high", "medium", "low"]).describe("high = stated explicitly; low = inferred"),
  notes: z.string().nullable().describe("Anything an estimator should check"),
});

export const TakeoffSchema = z.object({
  document_title: z.string().nullable(),
  line_items: z.array(LineItemSchema),
  assumptions: z.array(z.string()).describe("Assumptions made while extracting"),
  warnings: z.array(z.string()).describe("Unreadable pages, missing scales, conflicting numbers"),
});

export type LineItem = z.infer<typeof LineItemSchema>;
export type Takeoff = z.infer<typeof TakeoffSchema>;

/** Input for the extract_line_items tool. Exactly one of pdf_url / pdf_base64. */
export const ExtractInputSchema = z
  .object({
    pdf_url: z.string().url().optional(),
    pdf_base64: z.string().min(1).optional(),
    trade: z.string().max(100).optional(),
    instructions: z.string().max(2000).optional(),
  })
  .strict()
  .refine((v) => (v.pdf_url ? 1 : 0) + (v.pdf_base64 ? 1 : 0) === 1, {
    message: "Provide exactly one of pdf_url or pdf_base64",
  });

export type ExtractInput = z.infer<typeof ExtractInputSchema>;

export const SummarizeInputSchema = z
  .object({ line_items: z.array(LineItemSchema).min(1) })
  .strict();
