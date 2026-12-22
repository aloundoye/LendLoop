"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/convex/domain/tools";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ListSkeleton, LoadingRegion } from "@/components/page-states";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { timeAgo } from "@/lib/format";

export function AdminListings() {
  const removeTool = useMutation(api.admin.removeTool);
  const { results, status, loadMore } = usePaginatedQuery(api.admin.listTools, {}, { initialNumItems: 25 });

  if (status === "LoadingFirstPage") {
    return (
      <LoadingRegion label="Loading listings">
        <ListSkeleton />
      </LoadingRegion>
    );
  }
  if (results.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-card px-5 py-6 text-sm text-muted-foreground">
        No active listings.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        Removing a listing follows the same rules as an owner deleting it: it&apos;s blocked while a loan is out, pending
        requests are declined with notice, and loan history is kept. Every removal is written to the audit log.
      </p>
      <div className="rounded-xl border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tool</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead>Listed</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((tool) => (
              <TableRow key={tool.id}>
                <TableCell className="font-medium">{tool.name}</TableCell>
                <TableCell>{CATEGORY_LABELS[tool.category]}</TableCell>
                <TableCell>{tool.ownerName}</TableCell>
                <TableCell className="text-muted-foreground">{timeAgo(tool.createdAt)}</TableCell>
                <TableCell className="text-right">
                  <ConfirmDialog
                    trigger={
                      <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive">
                        Remove
                      </Button>
                    }
                    title={`Remove ${tool.name} (listed by ${tool.ownerName})?`}
                    description={
                      <p>
                        It disappears from Explore and any pending requests are declined. If it&apos;s currently lent
                        out, removal is refused until the owner marks it returned.
                      </p>
                    }
                    confirmLabel="Remove listing"
                    cancelLabel="Keep listing"
                    destructive
                    successMessage={`${tool.name} was removed`}
                    onConfirm={() => removeTool({ toolId: tool.id })}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button variant="outline" onClick={() => loadMore(25)} disabled={status === "LoadingMore"}>
          {status === "LoadingMore" ? "Loading…" : "Load more listings"}
        </Button>
      ) : null}
    </div>
  );
}
