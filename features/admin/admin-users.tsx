"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { ListSkeleton, LoadingRegion } from "@/components/page-states";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage, timeAgo } from "@/lib/format";

type AdminUser = FunctionReturnType<typeof api.admin.listUsers>["page"][number];

export function AdminUsers() {
  const { results, status, loadMore } = usePaginatedQuery(api.admin.listUsers, {}, { initialNumItems: 25 });

  if (status === "LoadingFirstPage") {
    return (
      <LoadingRegion label="Loading neighbors">
        <ListSkeleton />
      </LoadingRegion>
    );
  }

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        &ldquo;Trusted lender&rdquo; is a badge borrowers see on listings. It doesn&apos;t grant any permissions. Admin
        access is granted by an operator from the command line (see the README), never from this page.
      </p>
      <div className="rounded-xl border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>Trusted lender</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((user) => (
              <UserRow key={user.id} user={user} />
            ))}
          </TableBody>
        </Table>
      </div>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button variant="outline" onClick={() => loadMore(25)} disabled={status === "LoadingMore"}>
          {status === "LoadingMore" ? "Loading…" : "Load more"}
        </Button>
      ) : null}
    </div>
  );
}

function UserRow({ user }: { user: AdminUser }) {
  const setTrustedLender = useMutation(api.admin.setTrustedLender);
  const [pending, setPending] = useState(false);
  const switchId = `trusted-${user.id}`;

  async function toggle(trusted: boolean) {
    setPending(true);
    try {
      await setTrustedLender({ userId: user.id, trusted });
      toast.success(trusted ? `${user.displayName} is now a trusted lender` : `Removed ${user.displayName}'s badge`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <TableRow>
      <TableCell className="font-medium">
        {user.displayName}
        {user.isSelf ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
      </TableCell>
      <TableCell className="capitalize">{user.role}</TableCell>
      <TableCell className="text-muted-foreground">{timeAgo(user.createdAt)}</TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Switch
            id={switchId}
            checked={user.isTrustedLender}
            disabled={pending || user.isSelf}
            onCheckedChange={toggle}
            aria-label={`Trusted lender: ${user.displayName}`}
          />
          <label htmlFor={switchId} className="text-sm text-muted-foreground">
            {user.isSelf ? "Another admin must change yours" : user.isTrustedLender ? "Trusted" : "Not trusted"}
          </label>
        </div>
      </TableCell>
    </TableRow>
  );
}
