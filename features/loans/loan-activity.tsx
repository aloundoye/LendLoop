"use client";

import { useQuery } from "convex/react";
import { BellRing, ChevronDown, CircleX } from "lucide-react";
import { useId, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatTimestamp, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Recent automation activity for one loan. Loaded only when expanded, and the
 * backend serves it to the lender and borrower only. Entries are fixed labels
 * built from enum values, never raw integration data.
 */
export function LoanActivity({ loanId }: { loanId: Id<"loans"> }) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  return (
    <div className="mt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-md py-1 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform", open && "rotate-180")} />
        Notifications
      </button>
      <div id={regionId} hidden={!open}>
        {open ? <ActivityList loanId={loanId} /> : null}
      </div>
    </div>
  );
}

function ActivityList({ loanId }: { loanId: Id<"loans"> }) {
  const entries = useQuery(api.loans.loanActivity, { loanId });
  if (entries === undefined) {
    return (
      <p role="status" className="py-2 pl-5 text-sm text-muted-foreground">
        Loading activity…
      </p>
    );
  }
  if (entries.length === 0) {
    return (
      <p className="py-2 pl-5 text-sm text-muted-foreground">
        Nothing sent yet. Notifications usually go out within a minute.
      </p>
    );
  }
  return (
    <ol className="mt-1 max-w-xl space-y-2 border-l border-border py-1 pl-4">
      {entries.map((entry) => {
        const failed = entry.kind === "notification_failed" || entry.kind === "reminder_failed";
        const Icon = failed ? CircleX : BellRing;
        return (
          <li key={entry.id} className="flex items-start gap-2 text-sm">
            <Icon
              aria-hidden="true"
              className={cn("mt-0.5 size-4 shrink-0", failed ? "text-status-overdue" : "text-status-active")}
            />
            <span className={failed ? "text-status-overdue" : "text-foreground"}>{entry.label}</span>
            <time
              dateTime={new Date(entry.occurredAt).toISOString()}
              title={formatTimestamp(entry.occurredAt)}
              className="ml-auto shrink-0 text-muted-foreground"
            >
              {timeAgo(entry.occurredAt)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}
