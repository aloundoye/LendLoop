import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";
import { Brand } from "@/components/brand";

export const metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <main id="main" className="flex flex-1 flex-col items-center gap-8 px-4 py-12">
      <Brand />
      {/* Clerk reads the URL; Suspense lets the rest of the page prerender. */}
      <Suspense>
        <SignUp fallbackRedirectUrl="/explore" />
      </Suspense>
    </main>
  );
}
