import { ConvexError } from "convex/values";

/**
 * Application errors cross the client boundary as `ConvexError` data, so the
 * UI can show `message` while code paths branch on `code`. Messages are
 * written for end users and never include internal identifiers or state.
 */
export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "LIMIT_EXCEEDED";

export type AppErrorData = { code: AppErrorCode; message: string };

export function appError(code: AppErrorCode, message: string): ConvexError<AppErrorData> {
  return new ConvexError({ code, message });
}
