import { clerkMiddleware } from "@clerk/nextjs/server";

/**
 * Clerk session handling + security headers for every route. Access checks
 * are not done here by path matching: the signed-in layout calls
 * `auth.protect()`, and the real authorization boundary is Convex, where every
 * function checks the verified identity and role itself.
 */

function convexOrigins(): string[] {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) return [];
  const http = new URL(url);
  const ws = new URL(url);
  ws.protocol = http.protocol === "https:" ? "wss:" : "ws:";
  return [http.origin, ws.origin];
}

export default clerkMiddleware(
  () => {},
  {
    // Clerk merges these with the origins its own scripts and frames need.
    contentSecurityPolicy: {
      directives: {
        "connect-src": convexOrigins(),
        // Clerk's sign-in UI draws decorative SVG backgrounds as data: URLs.
        "img-src": ["data:"],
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
