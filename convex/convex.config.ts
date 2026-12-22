import { defineApp } from "convex/server";
import { v } from "convex/values";

/**
 * Environment variables are declared here so deploys fail fast when a
 * required value is missing and so functions get typed access via `env`.
 *
 * The automation variables are optional on purpose: LendLoop must keep
 * working (and keep accepting loan changes) when n8n is not configured.
 * Delivery and the signed integration endpoints fail closed instead.
 */
const app = defineApp({
  env: {
    /** Clerk Frontend API URL, e.g. https://verb-noun-00.clerk.accounts.dev */
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    /** n8n production webhook URL for Workflow A (loan event notifications). */
    N8N_LOAN_EVENTS_WEBHOOK_URL: v.optional(v.string()),
    /** HMAC secret for requests Convex sends to n8n (outbound direction). */
    CONVEX_TO_N8N_SIGNING_SECRET: v.optional(v.string()),
    /** HMAC secret for requests n8n sends to Convex (inbound direction). */
    N8N_TO_CONVEX_SIGNING_SECRET: v.optional(v.string()),
  },
});

export default app;
