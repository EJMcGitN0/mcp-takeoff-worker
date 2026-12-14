# mcp-takeoff-worker

An [MCP](https://modelcontextprotocol.io) server on Cloudflare Workers that reads construction PDFs (drawings, specifications, door and finish schedules, bid forms) and returns **structured quantity-takeoff line items** that an estimator can check and price.

Any MCP client can use it: Claude, Claude Code, Cursor, or your own agent. Point the client at one URL, and the agent gets two tools.

| Tool | What it does |
|---|---|
| `extract_line_items` | Takes a PDF (an https URL or base64) and returns line items, each with description, quantity, unit, CSI division, spec section, location, source page, confidence and notes. It also returns any assumptions and warnings. |
| `summarize_takeoff` | Totals line items by CSI division and unit, and counts the items with no quantity or low confidence. It is deterministic and makes no model call. |

```json
{
  "description": "Hollow metal door, 3'-0\" x 7'-0\"",
  "quantity": 12, "unit": "EA",
  "csi_division": "08", "spec_section": "08 11 13",
  "location": "Level 1", "source_page": 1,
  "confidence": "high", "notes": null
}
```

## Why it is built this way

- **No guessed quantities.** The prompt and schema only allow a quantity that is written in the document or can be counted directly. Anything else comes back as `quantity: null` with a note saying why. A takeoff tool that invents numbers is worse than no tool at all.
- **Schema-enforced output.** Extraction uses Claude's structured outputs with a Zod schema (`src/schema.ts`), so every response parses into typed line items or fails loudly.
- **The PDF goes straight to the model.** There's no text extraction step, so Claude reads tables, title blocks and schedules as they are laid out on the page.
- **Stateless Streamable HTTP.** Each `POST /mcp` request is self-contained, so the server needs no Durable Objects or sessions, and any isolate can answer any request.
- **Errors the agent can act on.** Tool failures come back as MCP results with `isError: true` and a short code (`invalid_input`, `fetch_failed`, `refused`, `incomplete`, `upstream_error`). The calling model can then fix its input, such as narrowing the scope with `trade`, instead of failing outright.

## Security

- **Bearer-token auth** on `/mcp`, compared in constant time. If no token is configured, every request is refused.
- **Secrets live in Workers secrets**, never in `wrangler.toml` or the repository.
- **SSRF protection** for `pdf_url`:
  - https only, with no embedded credentials.
  - Private, loopback, link-local and metadata addresses are blocked, and so are IPv6 literals.
  - Redirects are not followed.
  - `PDF_HOST_ALLOWLIST` can optionally restrict fetches to your document hosts.
- **Size limits** are enforced while the response streams (20 MB by default), and the PDF magic number is checked before anything reaches the model.
- **Origin check** on browser requests, as the MCP transport spec recommends against DNS rebinding.
- **Logging never includes document bytes, API keys or model output.** Internal error messages are logged, not returned to the client.

## Reliability and observability

- The Anthropic SDK retries 408/409/429/5xx and connection errors with backoff (`maxRetries: 3`, 120 s timeout).
- **Refusal fallback is on.** Requests send `fallbacks: "default"`, so if the model declines, the API retries the same request on a fallback model in the same call. Remove it in `src/extract.ts` if you don't want that.
- `stop_reason` is checked before the output is used. A `refusal` or a `max_tokens` cut-off becomes a clear tool error, not a half-parsed result.
- Every log line is one JSON object with `request_id` (the `cf-ray` header), the method, the tool, timings, token usage and the stop reason. Use `wrangler tail` or Workers Logs to search them.

## Run it

```bash
npm install
cp .dev.vars.example .dev.vars        # add your Claude API key and an MCP token
npm run dev                           # http://localhost:8787/mcp
```

Try it with curl:

```bash
curl -s localhost:8787/mcp \
  -H "authorization: Bearer $MCP_AUTH_TOKEN" -H "content-type: application/json" \
  -d @examples/tools-call.json
```

Or with the MCP Inspector: `npx @modelcontextprotocol/inspector`, using transport "Streamable HTTP", URL `http://localhost:8787/mcp`, and an `Authorization: Bearer …` header.

## Deploy

```bash
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put MCP_AUTH_TOKEN
npm run deploy
```

Then add the server to your MCP client. For Claude Code:

```bash
claude mcp add --transport http takeoff https://mcp-takeoff-worker.<you>.workers.dev/mcp \
  --header "Authorization: Bearer <token>"
```

## Configuration

| Name | Kind | Default | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | secret | — | Claude API key |
| `MCP_AUTH_TOKEN` | secret | — | Token that clients send as `Authorization: Bearer` |
| `CLAUDE_MODEL` | var | `claude-opus-5-5` | Model used for extraction |
| `MAX_PDF_BYTES` | var | `20000000` | Largest PDF accepted |
| `PDF_HOST_ALLOWLIST` | var | empty (any public host) | Comma-separated hostnames allowed for `pdf_url` |

## Tests

```bash
npm run check    # type check + 41 tests
```

The tests cover:
- MCP protocol behaviour: version negotiation, notifications, tool listing, and JSON-RPC errors.
- The HTTP transport: auth, origin checks, 202s for notifications, and batch rejection.
- PDF safety: SSRF cases, redirects, size limits, magic-number checks, and base64 handling.
- Extraction: that the request carries the document and schema, that each `stop_reason` maps to the right error, that API errors are handled, and that the document never appears in logs.

The tests use a fake Claude client, so they run offline and cost nothing. CI runs the type check, the tests, and a `wrangler` dry-run build.

## Layout

```
src/
  index.ts        Worker entry: routing, auth, origin check, JSON-RPC over HTTP
  mcp.ts          MCP methods: initialize, ping, tools/list, tools/call
  tools/index.ts  Tool definitions and input validation
  extract.ts      Claude call: PDF document block + structured output
  schema.ts       Zod schemas for tool input and takeoff output
  pdf.ts          URL validation, size-capped fetch, base64 handling
  summarize.ts    Deterministic roll-up by CSI division
  log.ts          Structured JSON logger
test/             Vitest suites (offline)
```

## Limits

- Quantities are only as good as the document. Scaled measurements from drawings, such as wall lengths, are deliberately not attempted, so treat the output as a first pass for an estimator to review, not a final takeoff.
- Very large drawing sets should be split by sheet or narrowed with `trade`, so each call stays well inside the model's output limit.

## License

MIT
