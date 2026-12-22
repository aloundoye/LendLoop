import { clerk, setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Primary journey on the real stack, with two real Clerk users:
 * sign in -> create listing -> request tool -> approve -> return.
 *
 * Requires E2E_LENDER_EMAIL and E2E_BORROWER_EMAIL: two existing users of the
 * Clerk development instance (e.g. lender+clerk_test@example.com). Sign-in
 * uses Clerk's testing helpers with a sign-in token, so no passwords are
 * stored anywhere.
 */
const LENDER = process.env.E2E_LENDER_EMAIL;
const BORROWER = process.env.E2E_BORROWER_EMAIL;

test.skip(!LENDER || !BORROWER, "Set E2E_LENDER_EMAIL and E2E_BORROWER_EMAIL to run the end-to-end journey.");

async function signedInPage(browser: Browser, emailAddress: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await setupClerkTestingToken({ page });
  await page.goto("/");
  await clerk.signIn({ page, emailAddress });
  await page.goto("/explore");
  await expect(page.getByRole("heading", { level: 1, name: "Explore tools" })).toBeVisible();
  return page;
}

test("lend a tool from listing to return", async ({ browser }) => {
  const toolName = `E2E hammer drill ${Date.now().toString(36)}`;

  // 1. Lender signs in and lists a tool.
  const lender = await signedInPage(browser, LENDER!);
  await lender.getByRole("link", { name: "My listings" }).click();
  await lender.getByRole("button", { name: "List a tool" }).first().click();
  const form = lender.getByRole("dialog", { name: "List a tool" });
  await form.getByLabel("Name").fill(toolName);
  await form.getByLabel("Category").click();
  await lender.getByRole("option", { name: "Power tools" }).click();
  await form.getByLabel("Condition").click();
  await lender.getByRole("option", { name: "Good" }).click();
  await form.getByLabel("Description").fill("SDS hammer drill with a case of masonry bits. Ear protection included.");
  await form.getByRole("button", { name: "List tool" }).click();
  await expect(form).toBeHidden();
  await expect(lender.getByRole("heading", { name: toolName })).toBeVisible();

  // 2. Borrower finds it and requests it (default dates: today to +2 days).
  const borrower = await signedInPage(browser, BORROWER!);
  const card = borrower.getByRole("listitem").filter({ has: borrower.getByRole("heading", { name: toolName }) });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Request to borrow" }).click();
  const requestDialog = borrower.getByRole("dialog", { name: `Borrow ${toolName}` });
  await requestDialog.getByRole("button", { name: "Send request" }).click();
  await expect(requestDialog).toBeHidden();
  await expect(card.getByText("You've asked for this.")).toBeVisible();

  // 3. Lender approves it.
  await lender.getByRole("link", { name: "Incoming" }).click();
  const pendingRow = lender
    .getByRole("region", { name: /Waiting for you/ })
    .getByRole("listitem")
    .filter({ hasText: toolName });
  await pendingRow.getByRole("button", { name: "Approve" }).click();
  const lentOut = lender.getByRole("region", { name: /Lent out/ }).getByRole("listitem").filter({ hasText: toolName });
  await expect(lentOut.getByText("Approved")).toBeVisible();

  // The borrower sees the approval in real time.
  await borrower.getByRole("link", { name: "My requests" }).click();
  await expect(
    borrower.getByRole("region", { name: /Approved/ }).getByRole("listitem").filter({ hasText: toolName }),
  ).toBeVisible();

  // 4. Lender marks it returned.
  await lentOut.getByRole("button", { name: "Mark returned" }).click();
  await lender.getByRole("alertdialog").getByRole("button", { name: "Yes, it's returned" }).click();
  const history = lender.getByRole("region", { name: /History/ }).getByRole("listitem").filter({ hasText: toolName });
  await expect(history.getByText("Returned")).toBeVisible();

  // Automation activity is visible to the lender for the loan.
  await history.getByRole("button", { name: "Notifications" }).click();
  await expect(history.getByRole("listitem").first()).toBeVisible();

  await expect(
    borrower.getByRole("region", { name: /History/ }).getByRole("listitem").filter({ hasText: toolName }).getByText("Returned"),
  ).toBeVisible();

  // Clean up: remove the listing (archived, since it has loan history).
  await lender.getByRole("link", { name: "My listings" }).click();
  const listing = lender.getByRole("listitem").filter({ has: lender.getByRole("heading", { name: toolName }) });
  await listing.getByRole("button", { name: "Remove" }).click();
  await lender.getByRole("alertdialog").getByRole("button", { name: "Remove listing" }).click();
  await expect(listing).toBeHidden();
});

test("signed-out visitors see the public catalog and are sent to sign in for app pages", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Borrow what you need. Lend what you don't.");
  await expect(page.getByRole("button", { name: "Sign in to lend or borrow" })).toBeVisible();
  await page.goto("/incoming");
  await expect(page).toHaveURL(/sign-in/);
});
