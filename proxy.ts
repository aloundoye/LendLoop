import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

/**
 * Route gate + security headers. This is a UX convenience: signed-out
 * visitors are redirected to sign in before a protected page renders. It is
 * NOT the authorization boundary; every Convex function checks the verified
 * identity and role itself, so calling Convex directly gains nothing.
 */
const isProtectedRoute = createRouteMatcher([
  "/explore(.*)",
  "/listings(.*)",
  "/requests(.*)",
  "/incoming(.*)",
  "/admin(.*)",
]);

function convexOrigins(): string[] {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) return [];
  const http = new URL(url);
  const ws = new URL(url);
  ws.protocol = http.protocol === "https:" ? "wss:" : "ws:";
  return [http.origin, ws.origin];
}

export default clerkMiddleware(
  async (auth, req) => {
    if (isProtectedRoute(req)) await auth.protect();
  },
  {
    // Clerk merges these with the origins its own scripts and frames need.
    contentSecurityPolicy: {
      directives: {
        "connect-src": convexOrigins(),
        "frame-ancestors": ["none"],
        "base-uri": ["self"],
        "form-action": ["self"],
        "object-src": ["none"],
      },
    },
  },
);

export const config = {
  matcher: [
    // Everything except Next internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
