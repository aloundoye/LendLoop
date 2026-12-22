import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";
import { Brand } from "@/components/brand";

export const metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <main id="main" className="flex flex-1 flex-col items-center gap-8 px-4 py-12">
      <Brand />
      {/* Clerk reads the URL; Suspense lets the rest of the page prerender. */}
      <Suspense>
        <SignIn fallbackRedirectUrl="/explore" />
      </Suspense>
    </main>
  );
}
