import { httpRouter } from "convex/server";
import {
  claimOverdueReminders,
  reportReminderResults,
  reportWorkflowFailure,
} from "./integrations/http";
import { INTEGRATION_PATHS } from "./integrations/schemas";

/**
 * HTTP surface of the deployment (https://<deployment>.convex.site).
 * Only signed n8n integration endpoints are exposed; the app itself talks to
 * Convex over its authenticated WebSocket client.
 */
const http = httpRouter();

http.route({ path: INTEGRATION_PATHS.claimReminders, method: "POST", handler: claimOverdueReminders });
http.route({ path: INTEGRATION_PATHS.reminderResults, method: "POST", handler: reportReminderResults });
http.route({ path: INTEGRATION_PATHS.workflowFailures, method: "POST", handler: reportWorkflowFailure });

export default http;
