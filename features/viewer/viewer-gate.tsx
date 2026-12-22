"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { Button } from "@/components/ui/button";
import { EmptyState, ListSkeleton, LoadingRegion } from "@/components/page-states";
import { errorMessage } from "@/lib/format";

export type Viewer = NonNullable<FunctionReturnType<typeof api.users.viewer>>;

const ViewerContext = createContext<Viewer | null>(null);

/** The signed-in user. Only usable below <ViewerGate>. */
export function useViewer(): Viewer {
  const viewer = useContext(ViewerContext);
  if (viewer === null) throw new Error("useViewer must be used inside <ViewerGate>");
  return viewer;
}

/** Optional variant for chrome that renders before the gate resolves. */
export function useOptionalViewer(): Viewer | null {
  return useContext(ViewerContext);
}

/**
 * Renders children only once Convex has validated the Clerk token AND the
 * user's record exists, so every query below can rely on `requireUser`.
 * This is a UX gate; the backend enforces authorization on every call.
 */
export function ViewerGate({ children, header }: { children: ReactNode; header: (viewer: Viewer | null) => ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { isSignedIn } = useAuth();
  const ensureCurrentUser = useMutation(api.users.ensureCurrentUser);
  const [stored, setStored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    ensureCurrentUser()
      .then(() => {
        if (!cancelled) setStored(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, ensureCurrentUser, attempt]);

  const viewer = useQuery(api.users.viewer, stored ? {} : "skip");

  let body: ReactNode;
  if (error) {
    body = (
      <EmptyState title="We couldn't load your account" action={<Button onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  } else if (isLoading || (isAuthenticated && (!stored || viewer === undefined))) {
    body = (
      <LoadingRegion label="Loading your account">
        <ListSkeleton />
      </LoadingRegion>
    );
  } else if (!isAuthenticated || viewer === null || viewer === undefined) {
    body = isSignedIn ? (
      <EmptyState title="Your session couldn't be confirmed">
        You&apos;re signed in, but LendLoop&apos;s backend didn&apos;t accept the session. If this is a new
        deployment, check the Clerk and Convex configuration in the README.
      </EmptyState>
    ) : (
      <EmptyState
        title="Sign in to lend or borrow"
        action={
          <SignInButton mode="modal">
            <Button size="lg">Sign in</Button>
          </SignInButton>
        }
      >
        Your neighbors&apos; tools are a sign-in away.
      </EmptyState>
    );
  } else {
    return (
      <ViewerContext.Provider value={viewer}>
        {header(viewer)}
        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
          {children}
        </main>
      </ViewerContext.Provider>
    );
  }

  return (
    <>
      {header(null)}
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        {body}
      </main>
    </>
  );
}
