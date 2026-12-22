/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { signRequest } from "../../convex/domain/signing";
import { addDays, utcDay } from "../../convex/domain/dates";

/** Every Convex module (including _generated, excluding type declarations). */
export const modules = import.meta.glob([
  "../../convex/**/*.ts",
  "../../convex/**/*.js",
  "!../../convex/**/*.d.ts",
]);

export function setupConvex() {
  return convexTest(schema, modules);
}

export type TestConvex = ReturnType<typeof setupConvex>;
export type AsUser = ReturnType<TestConvex["withIdentity"]>;

export const ISSUER = "https://test-issuer.clerk.accounts.dev";
export const INBOUND_SECRET = "inbound-test-secret-0123456789abcdef0123456789";
export const OUTBOUND_SECRET = "outbound-test-secret-0123456789abcdef012345678";
export const WEBHOOK_URL = "https://n8n.example.test/webhook/lendloop-loan-events";

/** Pins the clock (fake timers also stop scheduled functions running on their own). */
export const NOW = new Date("2026-03-10T12:00:00.000Z");
export const TODAY = utcDay(NOW.getTime());
export const day = (offset: number) => addDays(TODAY, offset);

/** Signs in a test user through the real ensureCurrentUser mutation. */
export async function signIn(
  t: TestConvex,
  name: string,
  extraClaims: Record<string, unknown> = {},
): Promise<{ as: AsUser; userId: Id<"users">; clerkUserId: string }> {
  const clerkUserId = `user_${name.toLowerCase()}`;
  const as = t.withIdentity({
    issuer: ISSUER,
    subject: clerkUserId,
    tokenIdentifier: `${ISSUER}|${clerkUserId}`,
    givenName: name,
    ...extraClaims,
  });
  const viewer = await as.mutation(api.users.ensureCurrentUser, {});
  return { as, userId: viewer.id, clerkUserId };
}

export async function makeAdmin(t: TestConvex, userId: Id<"users">) {
  await t.run(async (ctx) => {
    await ctx.db.patch("users", userId, { role: "admin" });
  });
}

export async function createTool(as: AsUser, name = "Cordless drill") {
  return await as.mutation(api.tools.createTool, {
    name,
    category: "power_tools",
    condition: "good",
    description: "18V drill with two batteries and a charger.",
  });
}

/** Sends a correctly signed request to one of the n8n integration endpoints. */
export async function signedFetch(
  t: TestConvex,
  path: string,
  body: unknown,
  options: {
    secret?: string;
    requestId?: string;
    timestampSeconds?: number;
    rawBody?: string;
    signedBody?: string;
    signedPath?: string;
  } = {},
) {
  const raw = options.rawBody ?? JSON.stringify(body);
  const headers = await signRequest({
    secret: options.secret ?? INBOUND_SECRET,
    method: "POST",
    path: options.signedPath ?? path,
    body: options.signedBody ?? raw,
    timestampSeconds: options.timestampSeconds ?? Math.floor(Date.now() / 1000),
    requestId: options.requestId ?? crypto.randomUUID(),
  });
  return await t.fetch(path, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: raw,
  });
}
