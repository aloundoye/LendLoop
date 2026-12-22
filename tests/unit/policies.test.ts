import { describe, expect, it } from "vitest";
import { describeActivity } from "../../convex/domain/automation";
import { DELIVERY_POLICY, retryDelayMs } from "../../convex/domain/backoff";
import { sanitizeOperationalText } from "../../convex/domain/sanitize";
import { sanitizeDisplayName, toolInputSchema } from "../../convex/domain/validation";

describe("retry backoff", () => {
  it("grows exponentially, stays within [delay/2, delay] and is capped", () => {
    expect(retryDelayMs(1, 0)).toBe(DELIVERY_POLICY.baseDelayMs / 2);
    expect(retryDelayMs(1, 0.999999)).toBeLessThanOrEqual(DELIVERY_POLICY.baseDelayMs);
    expect(retryDelayMs(3, 0)).toBe((DELIVERY_POLICY.baseDelayMs * 4) / 2);
    expect(retryDelayMs(20, 1)).toBe(DELIVERY_POLICY.maxDelayMs);
  });
});

describe("operational text sanitization", () => {
  it("drops stack traces and redacts credentials, signatures and emails", () => {
    const raw =
      "Request failed: Bearer abc.def.ghi sig v1=" +
      "a".repeat(64) +
      " for ada@example.com secret=hunter2\n    at Object.<anonymous> (/srv/app.js:1:1)";
    const clean = sanitizeOperationalText(raw);
    expect(clean).not.toContain("hunter2");
    expect(clean).not.toContain("ada@example.com");
    expect(clean).not.toContain("a".repeat(64));
    expect(clean).not.toContain("abc.def.ghi");
    expect(clean).not.toContain("at Object");
    expect(clean).toContain("Request failed");
  });

  it("truncates long messages", () => {
    expect(sanitizeOperationalText("x ".repeat(500)).length).toBeLessThanOrEqual(300);
  });
});

describe("listing input validation", () => {
  const valid = {
    name: "  Hedge trimmer ",
    category: "gardening",
    condition: "good",
    description: "Electric, 50cm blade. Works great on small hedges.",
  };

  it("trims and accepts valid input", () => {
    expect(toolInputSchema.parse(valid).name).toBe("Hedge trimmer");
  });

  it("rejects unknown fields, bad enums, control characters and oversize text", () => {
    expect(toolInputSchema.safeParse({ ...valid, ownerId: "x" }).success).toBe(false);
    expect(toolInputSchema.safeParse({ ...valid, category: "weapons" }).success).toBe(false);
    expect(toolInputSchema.safeParse({ ...valid, name: "Saw\u0000" }).success).toBe(false);
    expect(toolInputSchema.safeParse({ ...valid, name: "Saw\nblade" }).success).toBe(false);
    expect(toolInputSchema.safeParse({ ...valid, description: "x".repeat(501) }).success).toBe(false);
  });

  it("keeps HTML as inert text (React escapes it on render)", () => {
    const parsed = toolInputSchema.parse({ ...valid, name: "<script>alert(1)</script>" });
    expect(parsed.name).toBe("<script>alert(1)</script>");
  });
});

describe("display names", () => {
  it("keeps only a sanitized first name", () => {
    expect(sanitizeDisplayName("  Ada   Lovelace ")).toBe("Ada");
    expect(sanitizeDisplayName("")).toBeNull();
    expect(sanitizeDisplayName(undefined)).toBeNull();
  });
});

describe("activity labels", () => {
  it("are derived from enums only", () => {
    expect(describeActivity("notification_sent", "loan.requested")).toBe(
      "Borrow request notification sent to the lender",
    );
    expect(describeActivity("notification_sent", "loan.approved")).toBe("Approval notification sent to the borrower");
    expect(describeActivity("notification_failed", "loan.approved")).toBe(
      "Approval notification to the borrower failed to deliver",
    );
    expect(describeActivity("reminder_sent", "overdue_reminder")).toBe("Overdue reminder sent");
  });
});
