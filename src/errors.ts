export type ToolErrorCode = "invalid_input" | "fetch_failed" | "upstream_error" | "refused" | "incomplete";

/** An error that is safe to show to the MCP client. Anything else is reported as a generic failure. */
export class ToolError extends Error {
  constructor(public readonly code: ToolErrorCode, message: string) {
    super(message);
    this.name = "ToolError";
  }
}
