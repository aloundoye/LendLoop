/**
 * Scrubs free-form operational text (n8n error messages) before it is
 * stored or shown to administrators. Defense in depth: the n8n error
 * workflow applies the same rules before sending, and Convex applies them
 * again on receipt.
 */
const REDACTIONS: ReadonlyArray<[RegExp, string]> = [
  [/\bv1=[0-9a-f]{16,}\b/gi, "v1=[redacted]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted-jwt]"],
  [/\b(?:sk|pk|rk)_(?:test|live)_[A-Za-z0-9]+/g, "[redacted-key]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]"],
  [/\b[0-9a-f]{32,}\b/gi, "[redacted-hex]"],
  [/(secret|password|token|apikey|api_key)(["']?\s*[:=]\s*["']?)[^\s"',;]+/gi, "$1$2[redacted]"],
];

export const MAX_INCIDENT_MESSAGE_LENGTH = 300;

export function sanitizeOperationalText(raw: string, maxLength = MAX_INCIDENT_MESSAGE_LENGTH): string {
  // Keep only the first line: stack traces and multi-line dumps are dropped.
  let text = raw.split(/\r?\n/)[0] ?? "";
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of REDACTIONS) text = text.replace(pattern, replacement);
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1)}…`;
  return text || "Unspecified error";
}
