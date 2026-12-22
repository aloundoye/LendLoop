"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState, ListSkeleton, LoadingRegion, PageHeader, SectionHeading } from "@/components/page-states";
import { Button } from "@/components/ui/button";
import { groupLoans, LoanList, LoanRow, type LoanSummary } from "@/features/loans/loan-row";
import { errorMessage, formatRange, todayUtc } from "@/lib/format";

export function IncomingPage() {
  const loans = useQuery(api.loans.incomingRequests);
  const [today] = useState(todayUtc);

  return (
    <>
      <PageHeader title="Incoming requests" description="Neighbors asking to borrow your tools." />
      {loans === undefined ? (
        <LoadingRegion label="Loading requests">
          <ListSkeleton />
        </LoadingRegion>
      ) : loans.length === 0 ? (
        <EmptyState
          title="No requests yet"
          action={
            <Button asChild variant="outline">
              <Link href="/listings">Go to my listings</Link>
            </Button>
          }
        >
          When someone asks to borrow one of your tools, it shows up here for you to approve or decline.
        </EmptyState>
      ) : (
        <Sections loans={loans} today={today} />
      )}
    </>
  );
}

function Sections({ loans, today }: { loans: LoanSummary[]; today: string }) {
  const groups = groupLoans(loans, today);
  const out = [...groups.overdue, ...groups.active];
  return (
    <div className="space-y-10">
      <section aria-labelledby="pending">
        <SectionHeading id="pending" count={groups.pending.length}>Waiting for you</SectionHeading>
        {groups.pending.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-card px-5 py-4 text-sm text-muted-foreground">
            You&apos;re all caught up.
          </p>
        ) : (
          <LoanList>
            {groups.pending.map((loan) => (
              <PendingRow key={loan.id} loan={loan} today={today} />
            ))}
          </LoanList>
        )}
      </section>

      {out.length > 0 ? (
        <section aria-labelledby="out">
          <SectionHeading id="out" count={out.length}>Lent out</SectionHeading>
          <LoanList>
            {out.map((loan) => (
              <LoanRow
                key={loan.id}
                loan={loan}
                today={today}
                who={`With ${loan.counterpartName}`}
                actions={<MarkReturned loan={loan} />}
              />
            ))}
          </LoanList>
        </section>
      ) : null}

      {groups.history.length > 0 ? (
        <section aria-labelledby="history">
          <SectionHeading id="history" count={groups.history.length}>History</SectionHeading>
          <LoanList>
            {groups.history.map((loan) => (
              <LoanRow key={loan.id} loan={loan} today={today} who={`From ${loan.counterpartName}`} />
            ))}
          </LoanList>
        </section>
      ) : null}
    </div>
  );
}

function PendingRow({ loan, today }: { loan: LoanSummary; today: string }) {
  const approveLoan = useMutation(api.loans.approveLoan);
  const declineLoan = useMutation(api.loans.declineLoan);
  const [approving, setApproving] = useState(false);
  const stale = loan.startDate < today;
  const blocked = stale || loan.conflictsWithApproved;

  async function approve() {
    setApproving(true);
    try {
      await approveLoan({ loanId: loan.id });
      toast.success(`Approved: ${loan.tool.name} for ${loan.counterpartName}`, {
        description: "They've been notified. Mark it returned when you get it back.",
      });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setApproving(false);
    }
  }

  return (
    <LoanRow
      loan={loan}
      today={today}
      who={`From ${loan.counterpartName}`}
      note={
        blocked ? (
          <p className="mt-2 text-sm text-status-pending">
            {stale
              ? "The start date has passed, so this can't be approved. Decline it and they can ask again."
              : "These dates overlap a loan you've already approved."}
          </p>
        ) : null
      }
      actions={
        <>
          <ConfirmDialog
            trigger={<Button variant="outline">Decline</Button>}
            title={`Decline ${loan.counterpartName}'s request?`}
            description={<p>They&apos;ll be told {loan.tool.name} isn&apos;t available for {formatRange(loan)}.</p>}
            confirmLabel="Decline request"
            cancelLabel="Go back"
            destructive
            successMessage="Request declined"
            onConfirm={() => declineLoan({ loanId: loan.id })}
          />
          {blocked ? null : (
            <Button onClick={approve} disabled={approving} aria-busy={approving}>
              {approving ? "Approving…" : "Approve"}
            </Button>
          )}
        </>
      }
    />
  );
}

function MarkReturned({ loan }: { loan: LoanSummary }) {
  const markLoanReturned = useMutation(api.loans.markLoanReturned);
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">Mark returned</Button>}
      title={`Got ${loan.tool.name} back?`}
      description={<p>This closes the loan with {loan.counterpartName}, and the tool is free to lend again.</p>}
      confirmLabel="Yes, it's returned"
      cancelLabel="Not yet"
      successMessage={`${loan.tool.name} is back on the shelf`}
      onConfirm={() => markLoanReturned({ loanId: loan.id })}
    />
  );
}
