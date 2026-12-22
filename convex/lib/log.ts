/**
 * Structured, allow-listed logging. Callers pass identifiers and enum-like
 * codes only; payloads, secrets, signatures and free-form upstream error text
 * are never logged. Convex captures stdout per function execution.
 */
type LogValue = string | number | boolean | null | undefined;

export function logEvent(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, LogValue> = {},
): void {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
