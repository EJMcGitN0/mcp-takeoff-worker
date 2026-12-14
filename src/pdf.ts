import { ToolError } from "./errors.js";

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

/** Hostnames that must never be fetched, even if DNS would allow it. */
function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  // Reject every IPv6 literal: public PDFs are served by name, and this avoids mapped-address tricks.
  if (h.includes(":")) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function validatePdfUrl(raw: string, allowlist: string[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ToolError("invalid_input", "pdf_url is not a valid URL");
  }
  if (url.protocol !== "https:") throw new ToolError("invalid_input", "pdf_url must use https");
  if (url.username || url.password) throw new ToolError("invalid_input", "pdf_url must not contain credentials");
  if (isBlockedHost(url.hostname)) throw new ToolError("invalid_input", "pdf_url host is not allowed");
  if (allowlist.length > 0 && !allowlist.includes(url.hostname.toLowerCase())) {
    throw new ToolError("invalid_input", `pdf_url host must be one of: ${allowlist.join(", ")}`);
  }
  return url;
}

export function assertPdf(bytes: Uint8Array, maxBytes: number): void {
  if (bytes.byteLength === 0) throw new ToolError("invalid_input", "PDF is empty");
  if (bytes.byteLength > maxBytes) throw new ToolError("invalid_input", `PDF is larger than ${maxBytes} bytes`);
  if (!PDF_MAGIC.every((b, i) => bytes[i] === b)) throw new ToolError("invalid_input", "File is not a PDF");
}

export function decodeBase64Pdf(b64: string, maxBytes: number): Uint8Array {
  const clean = b64.replace(/^data:application\/pdf;base64,/, "").replace(/\s+/g, "");
  if (clean.length * 0.75 > maxBytes + 3) throw new ToolError("invalid_input", `PDF is larger than ${maxBytes} bytes`);
  let bin: string;
  try {
    bin = atob(clean);
  } catch {
    throw new ToolError("invalid_input", "pdf_base64 is not valid base64");
  }
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  assertPdf(bytes, maxBytes);
  return bytes;
}

/** Fetch a PDF with a timeout, no redirects to other hosts, and a streamed size cap. */
export async function fetchPdf(
  url: URL,
  maxBytes: number,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<Uint8Array> {
  const res = await fetchImpl(url.toString(), {
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: "application/pdf" },
  }).catch((err: unknown) => {
    throw new ToolError("fetch_failed", `Could not fetch PDF: ${err instanceof Error ? err.name : "error"}`);
  });
  if (res.status >= 300 && res.status < 400) throw new ToolError("fetch_failed", "PDF URL redirects; pass the final URL");
  if (!res.ok) throw new ToolError("fetch_failed", `PDF URL returned HTTP ${res.status}`);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new ToolError("invalid_input", `PDF is larger than ${maxBytes} bytes`);
  if (!res.body) throw new ToolError("fetch_failed", "PDF response had no body");

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ToolError("invalid_input", `PDF is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.byteLength;
  }
  assertPdf(bytes, maxBytes);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
