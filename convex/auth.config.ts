import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

/**
 * Convex verifies Clerk-issued JWTs against the issuer's JWKS. Tokens must be
 * minted for the "convex" audience (Clerk's Convex integration), so a session
 * token issued for any other audience is rejected.
 */
export default {
  providers: [
    {
      domain: env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
