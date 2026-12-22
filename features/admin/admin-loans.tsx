"use client";

import { usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { displayState, LOAN_STATUSES, type LoanStatus } from "@/convex/domain/loanStateMachine";
import { ListSkeleton, LoadingRegion } from "@/components/page-states";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRange, todayUtc } from "@/lib/format";

const STATUS_LABELS: Record<LoanStatus, string> = {
  pending: "Pending",
  approved: "Approved (incl. overdue)",
  declined: "Declined",
  cancelled: "Cancelled",
  returned: "Returned",
};

export function AdminLoans() {
  const [today] = useState(todayUtc);
  const [status, setStatus] = useState<LoanStatus | "all">("all");
  const { results, status: loadStatus, loadMore } = usePaginatedQuery(
    api.admin.listLoans,
    status === "all" ? {} : { status },
    { initialNumItems: 25 },
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Label htmlFor="loan-status">Status</Label>
        <Select value={status} onValueChange={(value) => setStatus(value as LoanStatus | "all")}>
          <SelectTrigger id="loan-status" className="w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All loans</SelectItem>
            {LOAN_STATUSES.map((value) => (
              <SelectItem key={value} value={value}>
                {STATUS_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {loadStatus === "LoadingFirstPage" ? (
        <LoadingRegion label="Loading loans">
          <ListSkeleton />
        </LoadingRegion>
      ) : results.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-card px-5 py-6 text-sm text-muted-foreground">
          {status === "all" ? "No loans yet." : `No ${STATUS_LABELS[status].toLowerCase()} loans.`}
        </p>
      ) : (
        <div className="rounded-xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tool</TableHead>
                <TableHead>Lender</TableHead>
                <TableHead>Borrower</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.map((loan) => (
                <TableRow key={loan.id}>
                  <TableCell className="font-medium">
                    {loan.toolName}
                    {loan.toolRemoved ? <span className="font-normal text-muted-foreground"> (removed)</span> : null}
                  </TableCell>
                  <TableCell>{loan.lenderName}</TableCell>
                  <TableCell>{loan.borrowerName}</TableCell>
                  <TableCell className="tabular">{formatRange(loan)}</TableCell>
                  <TableCell>
                    <StatusBadge state={displayState(loan, today)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {loadStatus === "CanLoadMore" || loadStatus === "LoadingMore" ? (
        <Button variant="outline" onClick={() => loadMore(25)} disabled={loadStatus === "LoadingMore"}>
          {loadStatus === "LoadingMore" ? "Loading…" : "Load more loans"}
        </Button>
      ) : null}
    </div>
  );
}
