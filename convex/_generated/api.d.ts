/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as automation_activity from "../automation/activity.js";
import type * as automation_delivery from "../automation/delivery.js";
import type * as automation_outbox from "../automation/outbox.js";
import type * as crons from "../crons.js";
import type * as domain_automation from "../domain/automation.js";
import type * as domain_backoff from "../domain/backoff.js";
import type * as domain_dates from "../domain/dates.js";
import type * as domain_loanStateMachine from "../domain/loanStateMachine.js";
import type * as domain_sanitize from "../domain/sanitize.js";
import type * as domain_signing from "../domain/signing.js";
import type * as domain_tools from "../domain/tools.js";
import type * as domain_validation from "../domain/validation.js";
import type * as http from "../http.js";
import type * as integrations_http from "../integrations/http.js";
import type * as integrations_idempotency from "../integrations/idempotency.js";
import type * as integrations_incidents from "../integrations/incidents.js";
import type * as integrations_reminders from "../integrations/reminders.js";
import type * as integrations_schemas from "../integrations/schemas.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_log from "../lib/log.js";
import type * as loans from "../loans.js";
import type * as maintenance from "../maintenance.js";
import type * as provisioning from "../provisioning.js";
import type * as seed from "../seed.js";
import type * as tools from "../tools.js";
import type * as users from "../users.js";
import type * as validators from "../validators.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  "automation/activity": typeof automation_activity;
  "automation/delivery": typeof automation_delivery;
  "automation/outbox": typeof automation_outbox;
  crons: typeof crons;
  "domain/automation": typeof domain_automation;
  "domain/backoff": typeof domain_backoff;
  "domain/dates": typeof domain_dates;
  "domain/loanStateMachine": typeof domain_loanStateMachine;
  "domain/sanitize": typeof domain_sanitize;
  "domain/signing": typeof domain_signing;
  "domain/tools": typeof domain_tools;
  "domain/validation": typeof domain_validation;
  http: typeof http;
  "integrations/http": typeof integrations_http;
  "integrations/idempotency": typeof integrations_idempotency;
  "integrations/incidents": typeof integrations_incidents;
  "integrations/reminders": typeof integrations_reminders;
  "integrations/schemas": typeof integrations_schemas;
  "lib/audit": typeof lib_audit;
  "lib/auth": typeof lib_auth;
  "lib/errors": typeof lib_errors;
  "lib/log": typeof lib_log;
  loans: typeof loans;
  maintenance: typeof maintenance;
  provisioning: typeof provisioning;
  seed: typeof seed;
  tools: typeof tools;
  users: typeof users;
  validators: typeof validators;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
