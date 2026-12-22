/** Outbox delivery retry policy (docs/integration-protocol.md, "Retries"). */
export const DELIVERY_POLICY = {
  /** Total attempts, including the first one. */
  maxAttempts: 6,
  baseDelayMs: 30_000,
  maxDelayMs: 15 * 60_000,
  /** How long a claimed attempt may run before another worker may retry it. */
  leaseMs: 60_000,
  /** Network timeout for a single webhook call. */
  requestTimeoutMs: 10_000,
} as const;

/**
 * Exponential backoff with "equal jitter": half the exponential delay is
 * fixed, the other half is random. Keeps a minimum spacing while spreading
 * retries from many events that failed at the same moment.
 *
 * @param attempt the attempt that just failed (1-based)
 * @param random a number in [0, 1); injected so tests are deterministic
 */
export function retryDelayMs(attempt: number, random: number): number {
  const exponential = Math.min(
    DELIVERY_POLICY.maxDelayMs,
    DELIVERY_POLICY.baseDelayMs * 2 ** Math.max(0, attempt - 1),
  );
  const half = exponential / 2;
  return Math.round(half + random * half);
}
