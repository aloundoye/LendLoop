import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalRequest,
  sha256Hex,
  SIGNATURE_HEADERS,
  signRequest,
  TIMESTAMP_TOLERANCE_SECONDS,
  verifyRequest,
} from "../../convex/domain/signing";

const secret = "unit-test-secret-0123456789abcdef0123456789";
const path = "/integrations/n8n/overdue-reminders/claim";
const body = JSON.stringify({ runId: "11111111-1111-4111-8111-111111111111", note: "naïve ✓" });
const requestId = "8f7c4a52-6b1e-4c38-9d2f-0a1b2c3d4e5f";
const ts = 1_773_144_000;
const encode = (s: string) => new TextEncoder().encode(s);

async function verify(overrides: Partial<Parameters<typeof verifyRequest>[0]> = {}) {
  const headers = await signRequest({ secret, method: "POST", path, body, timestampSeconds: ts, requestId });
  return verifyRequest({
    secret,
    method: "POST",
    path,
    headers: new Headers(headers),
    rawBody: encode(body),
    nowSeconds: ts + 10,
    ...overrides,
  });
}

describe("canonical string", () => {
  it("matches an independent node:crypto implementation (the one n8n uses)", async () => {
    const headers = await signRequest({ secret, method: "post", path, body, timestampSeconds: ts, requestId });
    const bodyHash = createHash("sha256").update(body, "utf8").digest("hex");
    const canonical = ["LENDLOOP-HMAC-SHA256-V1", "POST", path, String(ts), requestId, bodyHash].join("\n");
    const expected = createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
    expect(headers[SIGNATURE_HEADERS.signature]).toBe(`v1=${expected}`);
    expect(await sha256Hex(body)).toBe(bodyHash);
    expect(canonicalRequest({ method: "post", path, timestampSeconds: ts, requestId, bodySha256: bodyHash })).toBe(
      canonical,
    );
  });
});

describe("documented test vector", () => {
  // docs/integration-protocol.md, "Worked example". If this fails, the code
  // and the published protocol disagree: fix one of them, never just the test.
  it("produces the signature published in the protocol docs", async () => {
    const body = '{"runId":"3f1e2d4c-5b6a-4789-8abc-def012345678","runDate":null,"cursor":null,"batchSize":50}';
    expect(await sha256Hex(body)).toBe("91c6c581684ce8015449760839e7725ee7368ac5ae9cae5850144069607a9c73");
    const headers = await signRequest({
      secret: "docs-example-secret-not-for-real-use-0123",
      method: "POST",
      path: "/integrations/n8n/overdue-reminders/claim",
      body,
      timestampSeconds: 1_798_000_000,
      requestId: "b6d0f3a2-9c41-4e7b-8f15-2a6c9e0d4b71",
    });
    expect(headers).toEqual({
      "x-lendloop-timestamp": "1798000000",
      "x-lendloop-request-id": "b6d0f3a2-9c41-4e7b-8f15-2a6c9e0d4b71",
      "x-lendloop-signature": "v1=fd07350f46593063b38cb81ac7e49fece0291978d164d6efcb15b0f9dc2dab0c",
    });
  });
});

describe("verifyRequest", () => {
  it("accepts a valid signature", async () => {
    expect(await verify()).toMatchObject({ ok: true, requestId, timestampSeconds: ts });
  });

  it("rejects a signature made with a different secret", async () => {
    const headers = await signRequest({
      secret: "another-secret-0123456789abcdef0123456789",
      method: "POST",
      path,
      body,
      timestampSeconds: ts,
      requestId,
    });
    expect(await verify({ headers: new Headers(headers) })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a modified payload", async () => {
    expect(await verify({ rawBody: encode(body.replace("naïve", "naive")) })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a different path or method", async () => {
    expect(await verify({ path: "/integrations/n8n/workflow-failures" })).toMatchObject({ ok: false });
    expect(await verify({ method: "PUT" })).toMatchObject({ ok: false });
  });

  it("rejects a tampered request id or timestamp header", async () => {
    const headers = new Headers(
      await signRequest({ secret, method: "POST", path, body, timestampSeconds: ts, requestId }),
    );
    headers.set(SIGNATURE_HEADERS.requestId, "00000000-0000-4000-8000-000000000000");
    expect(await verify({ headers })).toEqual({ ok: false, reason: "bad_signature" });

    headers.set(SIGNATURE_HEADERS.requestId, requestId);
    headers.set(SIGNATURE_HEADERS.timestamp, String(ts + 1));
    expect(await verify({ headers })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects timestamps outside the tolerance window, in both directions", async () => {
    expect(await verify({ nowSeconds: ts + TIMESTAMP_TOLERANCE_SECONDS })).toMatchObject({ ok: true });
    expect(await verify({ nowSeconds: ts + TIMESTAMP_TOLERANCE_SECONDS + 1 })).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
    expect(await verify({ nowSeconds: ts - TIMESTAMP_TOLERANCE_SECONDS - 1 })).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
  });

  it("rejects missing or malformed headers before computing a MAC", async () => {
    expect(await verify({ headers: new Headers() })).toEqual({ ok: false, reason: "missing_headers" });
    const headers = new Headers(
      await signRequest({ secret, method: "POST", path, body, timestampSeconds: ts, requestId }),
    );
    headers.set(SIGNATURE_HEADERS.signature, "sha256=deadbeef");
    expect(await verify({ headers })).toEqual({ ok: false, reason: "malformed_headers" });
  });

  it("refuses to sign with a short secret", async () => {
    await expect(
      signRequest({ secret: "short", method: "POST", path, body, timestampSeconds: ts, requestId }),
    ).rejects.toThrow(/at least/);
  });
});
