"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ListSkeleton, LoadingRegion, SectionHeading } from "@/components/page-states";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage, formatDay, formatTimestamp, timeAgo } from "@/lib/format";

/**
 * Operational view of the n8n integration. Shows identifiers and sanitized
 * error codes only: enough to find the run in n8n or the Convex logs, with no
 * payloads, recipients or secrets.
 */
export function AdminAutomation() {
  const overview = useQuery(api.admin.automationOverview);
  const audit = useQuery(api.admin.recentAuditEvents);

  if (overview === undefined) {
    return (
      <LoadingRegion label="Loading automation health">
        <ListSkeleton />
      </LoadingRegion>
    );
  }

  const undelivered = overview.failedEvents.length + overview.failedReminders.length;
  const status =
    undelivered > 0
      ? {
          tone: "bg-status-overdue-soft text-status-overdue",
          text: `${undelivered} notification${undelivered === 1 ? "" : "s"} or reminder${undelivered === 1 ? "" : "s"} could not be delivered. Loans are unaffected; retry them below.`,
        }
      : overview.openIncidents.length > 0
        ? {
            tone: "bg-status-pending-soft text-status-pending",
            text: "Everything was delivered, but some workflow runs failed along the way. Review and resolve them below.",
          }
        : {
            tone: "bg-status-active-soft text-status-active",
            text: "Everything delivered. No failed notifications, reminders or workflow runs.",
          };

  return (
    <div>
      <p role="status" className={`rounded-lg px-4 py-3 text-sm ${status.tone}`}>
        {status.text}
      </p>

      <SectionHeading className="mt-8" count={overview.failedEvents.length}>Notifications that gave up</SectionHeading>
      {overview.failedEvents.length === 0 ? (
        <Quiet>None. Failed deliveries retry automatically up to 6 times before landing here.</Quiet>
      ) : (
        <Panel>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Correlation ID</TableHead>
                <TableHead>Attempts</TableHead>
                <TableHead>Last error</TableHead>
                <TableHead>Failed</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.failedEvents.map((event) => (
                <TableRow key={event.id}>
                  <TableCell className="font-mono text-xs">{event.type}</TableCell>
                  <TableCell className="font-mono text-xs">{event.correlationId}</TableCell>
                  <TableCell className="tabular">
                    {event.attempts}
                    {event.replayCount > 0 ? ` (replayed ${event.replayCount}×)` : ""}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{event.errorCode ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {event.failedAt ? timeAgo(event.failedAt) : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <ReplayButton outboxId={event.id} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}

      <SectionHeading className="mt-8" count={overview.pendingEvents.length}>Waiting to send</SectionHeading>
      {overview.pendingEvents.length === 0 ? (
        <Quiet>Nothing queued.</Quiet>
      ) : (
        <Panel>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Correlation ID</TableHead>
                <TableHead>Attempts so far</TableHead>
                <TableHead>Last error</TableHead>
                <TableHead>Next try</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.pendingEvents.map((event) => (
                <TableRow key={event.id}>
                  <TableCell className="font-mono text-xs">{event.type}</TableCell>
                  <TableCell className="font-mono text-xs">{event.correlationId}</TableCell>
                  <TableCell className="tabular">{event.attempts}</TableCell>
                  <TableCell className="font-mono text-xs">{event.errorCode ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{timeAgo(event.nextAttemptAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}

      <SectionHeading className="mt-8" count={overview.failedReminders.length}>Overdue reminders that failed</SectionHeading>
      {overview.failedReminders.length === 0 ? (
        <Quiet>
          None. Failed reminders are listed here; re-running the reminder workflow in n8n retries them (up to 3
          attempts per loan per UTC day) without re-sending ones already delivered.
        </Quiet>
      ) : (
        <Panel>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reminder day (UTC)</TableHead>
                <TableHead>Attempts</TableHead>
                <TableHead>Last error</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.failedReminders.map((reminder) => (
                <TableRow key={reminder.id}>
                  <TableCell className="tabular">{formatDay(reminder.reminderDate, true)}</TableCell>
                  <TableCell className="tabular">{reminder.attempts}</TableCell>
                  <TableCell className="font-mono text-xs">{reminder.errorCode ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{timeAgo(reminder.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}

      <SectionHeading className="mt-8" count={overview.openIncidents.length}>Failed workflow runs</SectionHeading>
      {overview.openIncidents.length === 0 ? (
        <Quiet>No open incidents from the n8n error workflow.</Quiet>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {overview.openIncidents.map((incident) => (
            <li key={incident.id} className="grid gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0 space-y-1 text-sm">
                <p className="font-medium">
                  {incident.workflowName}
                  {incident.nodeName ? <span className="text-muted-foreground"> · {incident.nodeName}</span> : null}
                </p>
                <p className="break-words text-muted-foreground">{incident.message}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  execution {incident.executionId}
                  {incident.correlationId ? ` · correlation ${incident.correlationId}` : ""} ·{" "}
                  <time dateTime={new Date(incident.occurredAt).toISOString()}>
                    {formatTimestamp(incident.occurredAt)}
                  </time>
                </p>
              </div>
              <ResolveButton incidentId={incident.id} />
            </li>
          ))}
        </ul>
      )}

      <SectionHeading className="mt-8">Audit log</SectionHeading>
      {audit === undefined ? (
        <Quiet>Loading…</Quiet>
      ) : audit.length === 0 ? (
        <Quiet>No administrative actions yet.</Quiet>
      ) : (
        <Panel>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {audit.map((event) => (
                <TableRow key={event.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {formatTimestamp(event.createdAt)}
                  </TableCell>
                  <TableCell>{event.actorName ?? event.actorType}</TableCell>
                  <TableCell className="font-mono text-xs">{event.action}</TableCell>
                  <TableCell className="text-muted-foreground">{event.detail ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}
    </div>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-border bg-card">{children}</div>;
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function ReplayButton({ outboxId }: { outboxId: Id<"outboxEvents"> }) {
  const replay = useMutation(api.admin.replayOutboxEvent);
  const [pending, setPending] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      aria-busy={pending}
      onClick={async () => {
        setPending(true);
        try {
          await replay({ outboxId });
          toast.success("Queued for delivery", { description: "It moves to “Waiting to send” until delivered." });
        } catch (err) {
          toast.error(errorMessage(err));
        } finally {
          setPending(false);
        }
      }}
    >
      {pending ? "Queuing…" : "Retry now"}
    </Button>
  );
}

function ResolveButton({ incidentId }: { incidentId: Id<"automationIncidents"> }) {
  const resolve = useMutation(api.admin.resolveIncident);
  const [pending, setPending] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        try {
          await resolve({ incidentId });
          toast.success("Marked resolved");
        } catch (err) {
          toast.error(errorMessage(err));
        } finally {
          setPending(false);
        }
      }}
    >
      Mark resolved
    </Button>
  );
}
