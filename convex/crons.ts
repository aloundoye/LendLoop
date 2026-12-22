import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Safety net for outbox deliveries whose scheduled action never finished.
crons.interval("sweep stalled outbox events", { minutes: 2 }, internal.automation.outbox.sweepStalledEvents);

crons.daily(
  "prune expired integration records",
  { hourUTC: 3, minuteUTC: 17 },
  internal.maintenance.pruneExpiredRecords,
);

export default crons;
