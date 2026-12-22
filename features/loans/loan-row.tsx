import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "@/convex/_generated/api";
import { closedReasonLabel } from "@/convex/domain/automation";
import { displayState } from "@/convex/domain/loanStateMachine";
import { CATEGORY_LABELS } from "@/convex/domain/tools";
import { CategoryIcon } from "@/components/category-icon";
import { StatusBadge } from "@/components/status-badge";
import { daysOverdue, formatRange } from "@/lib/format";
import { LoanActivity } from "./loan-activity";

export type LoanSummary = FunctionReturnType<typeof api.loans.myRequests>[number];

/** Groups a participant's loans into the sections both loan pages use. */
export function groupLoans(loans: LoanSummary[], today: string) {
  const groups = {
    overdue: [] as LoanSummary[],
    pending: [] as LoanSummary[],
    active: [] as LoanSummary[],
    history: [] as LoanSummary[],
  };
  for (const loan of loans) {
    const state = displayState(loan, today);
    if (state === "overdue") groups.overdue.push(loan);
    else if (state === "pending") groups.pending.push(loan);
    else if (state === "approved") groups.active.push(loan);
    else groups.history.push(loan);
  }
  groups.active.sort((a, b) => a.startDate.localeCompare(b.startDate));
  groups.overdue.sort((a, b) => a.endDate.localeCompare(b.endDate));
  return groups;
}

/**
 * One loan as seen by a participant. `who` names the other person in the
 * viewer's terms ("From Sam" / "Lent by Ana"). Actions are passed in, so the
 * same row serves borrowers and lenders.
 */
export function LoanRow({
  loan,
  today,
  who,
  note,
  actions,
  showActivity = true,
}: {
  loan: LoanSummary;
  today: string;
  who: string;
  note?: ReactNode;
  actions?: ReactNode;
  showActivity?: boolean;
}) {
  const state = displayState(loan, today);
  const late = state === "overdue" ? daysOverdue(loan.endDate, today) : 0;

  return (
    <li className="grid gap-3 p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">
            {loan.tool.name}
            {loan.tool.isRemoved ? <span className="font-normal text-muted-foreground"> (listing removed)</span> : null}
          </h3>
          <StatusBadge state={state} />
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
          <CategoryIcon category={loan.tool.category} className="size-3.5" />
          <span className="sr-only">{CATEGORY_LABELS[loan.tool.category]}, </span>
          <span className="tabular text-foreground">{formatRange(loan)}</span>
          <span aria-hidden="true">·</span>
          <span>{who}</span>
        </p>
        {state === "overdue" ? (
          <p className="mt-2 text-sm font-medium text-status-overdue">
            Due back {late === 1 ? "yesterday" : `${late} days ago`}
          </p>
        ) : null}
        {loan.closedReason ? (
          <p className="mt-2 text-sm text-muted-foreground">{closedReasonLabel(loan.closedReason)}</p>
        ) : null}
        {note}
        {showActivity ? <LoanActivity loanId={loan.id} /> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-start gap-2 sm:justify-end">{actions}</div> : null}
    </li>
  );
}

export function LoanList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-border rounded-xl border border-border bg-card">{children}</ul>;
}
