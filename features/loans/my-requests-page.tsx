"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState, ListSkeleton, LoadingRegion, PageHeader, SectionHeading } from "@/components/page-states";
import { Button } from "@/components/ui/button";
import { groupLoans, LoanList, LoanRow, type LoanSummary } from "@/features/loans/loan-row";
import { formatRange, todayUtc } from "@/lib/format";

export function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  const [today] = useState(todayUtc);

  return (
    <>
      <PageHeader title="My requests" description="Things you've asked to borrow, and what happened next." />
      {loans === undefined ? (
        <LoadingRegion label="Loading your requests">
          <ListSkeleton />
        </LoadingRegion>
      ) : loans.length === 0 ? (
        <EmptyState
          title="You haven't asked to borrow anything yet"
          action={
            <Button asChild>
              <Link href="/explore">Explore tools</Link>
            </Button>
          }
        >
          Find a tool, pick your dates, and the lender gets a notification.
        </EmptyState>
      ) : (
        <Sections loans={loans} today={today} />
      )}
    </>
  );
}

function Sections({ loans, today }: { loans: LoanSummary[]; today: string }) {
  const groups = groupLoans(loans, today);
  return (
    <div className="space-y-10">
      {groups.overdue.length > 0 ? (
        <section aria-labelledby="overdue">
          <SectionHeading id="overdue" count={groups.overdue.length}>Please return</SectionHeading>
          <LoanList>
            {groups.overdue.map((loan) => (
              <LoanRow
                key={loan.id}
                loan={loan}
                today={today}
                who={`Lent by ${loan.counterpartName}`}
                note={
                  <p className="mt-1 text-sm text-muted-foreground">
                    Arrange the hand-off with {loan.counterpartName}; they&apos;ll mark it returned.
                  </p>
                }
              />
            ))}
          </LoanList>
        </section>
      ) : null}

      {groups.pending.length > 0 ? (
        <section aria-labelledby="pending">
          <SectionHeading id="pending" count={groups.pending.length}>Waiting for an answer</SectionHeading>
          <LoanList>
            {groups.pending.map((loan) => (
              <LoanRow
                key={loan.id}
                loan={loan}
                today={today}
                who={`Lent by ${loan.counterpartName}`}
                actions={<CancelRequest loan={loan} />}
              />
            ))}
          </LoanList>
        </section>
      ) : null}

      {groups.active.length > 0 ? (
        <section aria-labelledby="active">
          <SectionHeading id="active" count={groups.active.length}>Approved</SectionHeading>
          <LoanList>
            {groups.active.map((loan) => (
              <LoanRow key={loan.id} loan={loan} today={today} who={`Lent by ${loan.counterpartName}`} />
            ))}
          </LoanList>
        </section>
      ) : null}

      {groups.history.length > 0 ? (
        <section aria-labelledby="history">
          <SectionHeading id="history" count={groups.history.length}>History</SectionHeading>
          <LoanList>
            {groups.history.map((loan) => (
              <LoanRow key={loan.id} loan={loan} today={today} who={`Lent by ${loan.counterpartName}`} />
            ))}
          </LoanList>
        </section>
      ) : null}
    </div>
  );
}

function CancelRequest({ loan }: { loan: LoanSummary }) {
  const cancelLoan = useMutation(api.loans.cancelLoan);
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">Cancel request</Button>}
      title={`Cancel your request for ${loan.tool.name}?`}
      description={
        <p>
          {loan.counterpartName} will be told you no longer need it for {formatRange(loan)}. You can send a new
          request later.
        </p>
      }
      confirmLabel="Cancel request"
      cancelLabel="Keep request"
      destructive
      successMessage="Request cancelled"
      onConfirm={() => cancelLoan({ loanId: loan.id })}
    />
  );
}
