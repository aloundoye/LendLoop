import { clerkSetup } from "@clerk/testing/playwright";

/**
 * Obtains a Clerk testing token (bypasses bot protection for automated
 * sign-in). Needs CLERK_PUBLISHABLE_KEY / NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
 * and CLERK_SECRET_KEY of a development instance.
 */
export default async function globalSetup() {
  if (!process.env.E2E_LENDER_EMAIL || !process.env.E2E_BORROWER_EMAIL) return;
  await clerkSetup();
}
