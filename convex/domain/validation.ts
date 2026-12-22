import { z } from "zod";
import { TOOL_CATEGORIES, TOOL_CONDITIONS } from "./tools";

/**
 * Text rules shared by the listing form (client) and the mutations (server).
 * The server always re-validates; the client copy only gives faster feedback.
 *
 * Text is stored as plain text and rendered through React, which escapes it,
 * so these rules are about data quality and abuse, not about XSS.
 */

// C0 control characters other than tab/newline/carriage return, plus DEL.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// eslint-disable-next-line no-control-regex
const LINE_BREAKS = /[\r\n\u2028\u2029]/;

const singleLine = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .refine((value) => !CONTROL_CHARS.test(value) && !LINE_BREAKS.test(value), {
      message: `${label} can't contain line breaks or control characters.`,
    });

const multiLine = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .refine((value) => !CONTROL_CHARS.test(value), {
      message: `${label} can't contain control characters.`,
    });

export const toolInputSchema = z
  .object({
    name: singleLine("Name", 2, 80),
    category: z.enum(TOOL_CATEGORIES, "Choose a category."),
    condition: z.enum(TOOL_CONDITIONS, "Choose a condition."),
    description: multiLine("Description", 10, 500),
  })
  .strict();

export type ToolInput = z.infer<typeof toolInputSchema>;

/** Normalizes an identity-provided display name; we only keep a first name. */
export function sanitizeDisplayName(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(new RegExp(CONTROL_CHARS.source, "g"), "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")[0]
    ?.slice(0, 40);
  return cleaned ? cleaned : null;
}
