import { auth } from "@clerk/nextjs/server";
import { Suspense, type ReactNode } from "react";
import { ListSkeleton } from "@/components/page-states";
import { AppShell } from "@/features/viewer/app-shell";

/**
 * Signed-in area. Signed-out visitors are redirected to sign in here, on the
 * server, before any page renders. This is a UX gate: the authorization
 * boundary is Convex, where every function checks the verified identity.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <Suspense fallback={<LayoutFallback />}>
        <RequireSignIn>
          <AppShell>{children}</AppShell>
        </RequireSignIn>
      </Suspense>
    </div>
  );
}

async function RequireSignIn({ children }: { children: ReactNode }) {
  await auth.protect();
  return children;
}

function LayoutFallback() {
  return (
    <div aria-hidden="true" className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <ListSkeleton />
    </div>
  );
}
