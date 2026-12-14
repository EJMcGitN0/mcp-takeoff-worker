import type { LineItem } from "./schema.js";

export interface DivisionSummary {
  csi_division: string;
  item_count: number;
  totals: Record<string, number>;
  items_without_quantity: number;
  low_confidence: number;
}

/** Deterministic roll-up of line items by CSI division and unit. No model call. */
export function summarizeTakeoff(items: LineItem[]): DivisionSummary[] {
  const byDiv = new Map<string, DivisionSummary>();
  for (const item of items) {
    const div = item.csi_division ?? "unassigned";
    let s = byDiv.get(div);
    if (!s) {
      s = { csi_division: div, item_count: 0, totals: {}, items_without_quantity: 0, low_confidence: 0 };
      byDiv.set(div, s);
    }
    s.item_count++;
    if (item.confidence === "low") s.low_confidence++;
    if (item.quantity === null) {
      s.items_without_quantity++;
      continue;
    }
    const unit = item.unit === "other" ? (item.unit_other ?? "other") : item.unit;
    s.totals[unit] = round((s.totals[unit] ?? 0) + item.quantity);
  }
  return [...byDiv.values()].sort((a, b) => a.csi_division.localeCompare(b.csi_division));
}

const round = (n: number) => Math.round(n * 1000) / 1000;
