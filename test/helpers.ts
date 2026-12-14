import { createLogger } from "../src/log.js";
import type { Takeoff } from "../src/schema.js";

export const silentLogger = () => {
  const lines: Record<string, unknown>[] = [];
  return { logger: createLogger({}, (l) => lines.push(JSON.parse(l))), lines };
};

export const SAMPLE_TAKEOFF: Takeoff = {
  document_title: "Door Schedule A-601",
  line_items: [
    { description: "Hollow metal door, 3'-0\" x 7'-0\"", quantity: 12, unit: "EA", unit_other: null, csi_division: "08", spec_section: "08 11 13", location: "Level 1", source_page: 1, confidence: "high", notes: null },
    { description: "Hollow metal frame", quantity: 12, unit: "EA", unit_other: null, csi_division: "08", spec_section: "08 11 13", location: "Level 1", source_page: 1, confidence: "high", notes: null },
    { description: "Gypsum board partition, type P1", quantity: 1450.5, unit: "SF", unit_other: null, csi_division: "09", spec_section: "09 21 16", location: null, source_page: 2, confidence: "medium", notes: null },
    { description: "Gypsum board partition, type P2", quantity: null, unit: "SF", unit_other: null, csi_division: "09", spec_section: "09 21 16", location: null, source_page: 2, confidence: "low", notes: "No scale on sheet" },
  ],
  assumptions: [],
  warnings: [],
};

/** Smallest bytes that pass the PDF magic-number check. */
export const TINY_PDF = new TextEncoder().encode("%PDF-1.7\n%%EOF\n");
export const TINY_PDF_B64 = btoa(String.fromCharCode(...TINY_PDF));
