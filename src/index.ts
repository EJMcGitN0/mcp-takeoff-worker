import type { Env } from "./env.js";
import { createClaudeClient, extractLineItems } from "./extract.js";
import { createLogger, type Logger } from "./log.js";
import { handleRpc, RPC } from "./mcp.js";
import { decodeBase64Pdf, fetchPdf, toBase64, validatePdfUrl } from "./pdf.js";
import type { ToolDeps } from "./tools/index.js";

const MAX_BODY_BYTES = 30_000_000;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Constant-time comparison so the token can't be guessed byte by byte from response timing. */
export async function tokenMatches(given: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export function buildDeps(env: Env): ToolDeps {
  const maxBytes = Number(env.MAX_PDF_BYTES ?? 20_000_000);
  const allowlist = (env.PDF_HOST_ALLOWLIST ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return {
    async extract(input, logger: Logger) {
      const bytes = input.pdf_url
        ? await fetchPdf(validatePdfUrl(input.pdf_url, allowlist), maxBytes)
        : decodeBase64Pdf(input.pdf_base64!, maxBytes);
      logger.log("info", "pdf_loaded", { bytes: bytes.byteLength, source: input.pdf_url ? "url" : "base64" });
      return extractLineItems(createClaudeClient(env.ANTHROPIC_API_KEY), toBase64(bytes), {
        model: env.CLAUDE_MODEL ?? "claude-opus-5-5",
        trade: input.trade,
        instructions: input.instructions,
        logger,
      });
    },
  };
}

export async function handleRequest(request: Request, env: Env, deps: ToolDeps, logger: Logger): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/health") return json({ ok: true });
  if (url.pathname !== "/mcp") return json({ error: "not_found" }, 404);

  // Stateless server: no SSE stream to resume, so GET/DELETE are not offered.
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });

  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!(await tokenMatches(token, env.MCP_AUTH_TOKEN))) {
    logger.log("warn", "auth_failed");
    return json({ error: "unauthorized" }, 401, { "www-authenticate": 'Bearer realm="mcp"' });
  }

  // Browsers send Origin; reject cross-site calls (DNS-rebinding guard from the MCP transport spec).
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== url.host) return json({ error: "forbidden_origin" }, 403);

  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: RPC.PARSE, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) {
    return json({ jsonrpc: "2.0", id: null, error: { code: RPC.INVALID_REQUEST, message: "Batch requests are not supported" } }, 400);
  }

  const method = (body as { method?: unknown })?.method;
  const res = await handleRpc(body, deps, logger.child({ method: typeof method === "string" ? method : undefined }));
  return res === null ? new Response(null, { status: 202 }) : json(res);
}

export default {
  async fetch(request, env): Promise<Response> {
    const requestId = request.headers.get("cf-ray") ?? crypto.randomUUID();
    const logger = createLogger({ request_id: requestId });
    try {
      return await handleRequest(request, env, buildDeps(env), logger);
    } catch (e) {
      logger.log("error", "unhandled", { error: e instanceof Error ? e.message : String(e) });
      return json({ error: "internal_error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
