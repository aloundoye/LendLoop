/**
 * LendLoop request signing, version 1 (docs/integration-protocol.md).
 *
 *   canonical = "LENDLOOP-HMAC-SHA256-V1" "\n"
 *               METHOD                    "\n"   (uppercase)
 *               PATH                      "\n"   (URL pathname as sent, no query)
 *               TIMESTAMP                 "\n"   (Unix seconds, decimal)
 *               REQUEST_ID                "\n"   (unique per HTTP attempt)
 *               hex(SHA-256(raw body bytes))
 *
 *   X-LendLoop-Signature: v1=hex(HMAC-SHA256(secret, UTF-8(canonical)))
 *
 * Only Web Crypto is used, so this module runs unchanged in the Convex
 * runtime, in Node (tests) and in the edge-runtime test environment. The n8n
 * Code nodes implement the same canonical string with node:crypto.
 */

export const SIGNING_SCHEME = "LENDLOOP-HMAC-SHA256-V1";

export const SIGNATURE_HEADERS = {
  timestamp: "x-lendloop-timestamp",
  requestId: "x-lendloop-request-id",
  signature: "x-lendloop-signature",
} as const;

/** Maximum clock difference accepted in either direction, in seconds. */
export const TIMESTAMP_TOLERANCE_SECONDS = 300;
/** Secrets shorter than this are refused outright (use `openssl rand -hex 32`). */
export const MIN_SECRET_LENGTH = 32;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
const TIMESTAMP_PATTERN = /^\d{1,12}$/;
const SIGNATURE_PATTERN = /^v1=([0-9a-f]{64})$/;

const encoder = new TextEncoder();

export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const byte of view) out += byte.toString(16).padStart(2, "0");
  return out;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}

export function canonicalRequest(parts: {
  method: string;
  path: string;
  timestampSeconds: number;
  requestId: string;
  bodySha256: string;
}): string {
  return [
    SIGNING_SCHEME,
    parts.method.toUpperCase(),
    parts.path,
    String(parts.timestampSeconds),
    parts.requestId,
    parts.bodySha256,
  ].join("\n");
}

export function isUsableSecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH;
}

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

export type SignedHeaders = Record<
  (typeof SIGNATURE_HEADERS)[keyof typeof SIGNATURE_HEADERS],
  string
>;

export async function signRequest(input: {
  secret: string;
  method: string;
  path: string;
  body: string;
  timestampSeconds: number;
  requestId: string;
}): Promise<SignedHeaders> {
  if (!isUsableSecret(input.secret)) {
    throw new Error(`Signing secret must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  if (!REQUEST_ID_PATTERN.test(input.requestId)) {
    throw new Error("Request id must be 16-64 characters of [A-Za-z0-9-].");
  }
  const canonical = canonicalRequest({
    method: input.method,
    path: input.path,
    timestampSeconds: input.timestampSeconds,
    requestId: input.requestId,
    bodySha256: await sha256Hex(input.body),
  });
  const key = await hmacKey(input.secret, "sign");
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(canonical));
  return {
    [SIGNATURE_HEADERS.timestamp]: String(input.timestampSeconds),
    [SIGNATURE_HEADERS.requestId]: input.requestId,
    [SIGNATURE_HEADERS.signature]: `v1=${toHex(signature)}`,
  };
}

export type VerificationFailure =
  | "missing_headers"
  | "malformed_headers"
  | "stale_timestamp"
  | "bad_signature";

export type VerificationResult =
  | { ok: true; requestId: string; timestampSeconds: number; bodySha256: string }
  | { ok: false; reason: VerificationFailure };

type HeaderSource = { get(name: string): string | null };

/**
 * Verifies a signed request. The MAC comparison is done by
 * `crypto.subtle.verify`, so the platform crypto library compares the bytes
 * rather than a `===` on strings.
 */
export async function verifyRequest(input: {
  secret: string;
  method: string;
  path: string;
  headers: HeaderSource;
  rawBody: Uint8Array<ArrayBuffer>;
  nowSeconds: number;
  toleranceSeconds?: number;
}): Promise<VerificationResult> {
  const timestamp = input.headers.get(SIGNATURE_HEADERS.timestamp);
  const requestId = input.headers.get(SIGNATURE_HEADERS.requestId);
  const signature = input.headers.get(SIGNATURE_HEADERS.signature);
  if (!timestamp || !requestId || !signature) return { ok: false, reason: "missing_headers" };

  const signatureMatch = SIGNATURE_PATTERN.exec(signature);
  if (!TIMESTAMP_PATTERN.test(timestamp) || !REQUEST_ID_PATTERN.test(requestId) || !signatureMatch) {
    return { ok: false, reason: "malformed_headers" };
  }

  const timestampSeconds = Number(timestamp);
  const tolerance = input.toleranceSeconds ?? TIMESTAMP_TOLERANCE_SECONDS;
  if (Math.abs(input.nowSeconds - timestampSeconds) > tolerance) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const bodySha256 = await sha256Hex(input.rawBody);
  const canonical = canonicalRequest({
    method: input.method,
    path: input.path,
    timestampSeconds,
    requestId,
    bodySha256,
  });
  const key = await hmacKey(input.secret, "verify");
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    fromHex(signatureMatch[1]),
    encoder.encode(canonical),
  );
  if (!valid) return { ok: false, reason: "bad_signature" };
  return { ok: true, requestId, timestampSeconds, bodySha256 };
}
