import { describe, expect, it } from "vitest";
import { ToolError } from "../src/errors.js";
import { decodeBase64Pdf, fetchPdf, toBase64, validatePdfUrl } from "../src/pdf.js";
import { TINY_PDF, TINY_PDF_B64 } from "./helpers.js";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ToolError ? e.code : "other";
  }
  return "none";
};

describe("validatePdfUrl", () => {
  it("accepts public https URLs", () => {
    expect(validatePdfUrl("https://plans.example.com/a.pdf", []).hostname).toBe("plans.example.com");
  });

  it.each([
    "http://example.com/a.pdf",
    "https://localhost/a.pdf",
    "https://127.0.0.1/a.pdf",
    "https://10.1.2.3/a.pdf",
    "https://192.168.0.5/a.pdf",
    "https://172.20.0.1/a.pdf",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/a.pdf",
    "https://user:pw@example.com/a.pdf",
    "file:///etc/passwd",
    "not a url",
  ])("rejects %s", (u) => {
    expect(code(() => validatePdfUrl(u, []))).toBe("invalid_input");
  });

  it("enforces the host allowlist when set", () => {
    expect(code(() => validatePdfUrl("https://evil.com/a.pdf", ["plans.example.com"]))).toBe("invalid_input");
    expect(code(() => validatePdfUrl("https://plans.example.com/a.pdf", ["plans.example.com"]))).toBe("none");
  });
});

describe("base64 handling", () => {
  it("round-trips and accepts data URLs", () => {
    expect(decodeBase64Pdf(TINY_PDF_B64, 1000)).toEqual(TINY_PDF);
    expect(decodeBase64Pdf(`data:application/pdf;base64,${TINY_PDF_B64}`, 1000)).toEqual(TINY_PDF);
    expect(toBase64(TINY_PDF)).toBe(TINY_PDF_B64);
  });

  it("rejects non-PDFs, bad base64 and oversize input", () => {
    expect(code(() => decodeBase64Pdf(btoa("hello world"), 1000))).toBe("invalid_input");
    expect(code(() => decodeBase64Pdf("!!!", 1000))).toBe("invalid_input");
    expect(code(() => decodeBase64Pdf(TINY_PDF_B64, 5))).toBe("invalid_input");
  });
});

describe("fetchPdf", () => {
  const url = new URL("https://plans.example.com/a.pdf");
  const respond = (body: BodyInit | null, init: ResponseInit = {}) => (async () => new Response(body, init)) as typeof fetch;

  it("returns the bytes of a PDF", async () => {
    await expect(fetchPdf(url, 1000, respond(TINY_PDF))).resolves.toEqual(TINY_PDF);
  });

  it("refuses redirects, HTTP errors, non-PDFs and oversize bodies", async () => {
    const cases: [typeof fetch, string][] = [
      [respond(null, { status: 302, headers: { location: "https://169.254.169.254/" } }), "fetch_failed"],
      [respond("nope", { status: 404 }), "fetch_failed"],
      [respond("<html></html>"), "invalid_input"],
      [respond(new Uint8Array(2000)), "invalid_input"],
    ];
    for (const [impl, expected] of cases) {
      await expect(fetchPdf(url, 1000, impl)).rejects.toMatchObject({ code: expected });
    }
  });

  it("reports network failures without leaking details", async () => {
    const boom = (async () => { throw new TypeError("connect ECONNREFUSED 10.0.0.1"); }) as typeof fetch;
    await expect(fetchPdf(url, 1000, boom)).rejects.toMatchObject({ code: "fetch_failed", message: "Could not fetch PDF: TypeError" });
  });
});
