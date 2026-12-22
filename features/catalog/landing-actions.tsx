"use client";

import { Show, SignInButton } from "@clerk/nextjs";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/**
 * The only session-dependent parts of the landing page. Rendered on the
 * client so the rest of the page stays static (prerendered).
 */
export function HeaderAction() {
  return (
    <Show when="signed-in">
      <Button asChild variant="outline">
        <Link href="/explore">Open LendLoop</Link>
      </Button>
    </Show>
  );
}

export function HeroActions() {
  return (
    <>
      <Show when="signed-out">
        <SignInButton mode="modal" forceRedirectUrl="/explore">
          <Button size="lg" className="h-11 px-5 text-base">
            Sign in to lend or borrow
          </Button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <Button asChild size="lg" className="h-11 px-5 text-base">
          <Link href="/explore">Browse tools</Link>
        </Button>
      </Show>
    </>
  );
}
