"use client";

import { EmptyState, PageHeader } from "@/components/page-states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdminAutomation } from "@/features/admin/admin-automation";
import { AdminListings } from "@/features/admin/admin-listings";
import { AdminLoans } from "@/features/admin/admin-loans";
import { AdminUsers } from "@/features/admin/admin-users";
import { useViewer } from "@/features/viewer/viewer-gate";

export function AdminPage() {
  const viewer = useViewer();

  // Convenience only: every admin query and mutation calls requireAdmin.
  if (viewer.role !== "admin") {
    return (
      <EmptyState title="Administrators only">
        This area is for LendLoop administrators. If you need access, ask whoever runs your LendLoop.
      </EmptyState>
    );
  }

  return (
    <>
      <PageHeader title="Administration" description="Loans, listings, neighbors and automation health." />
      <Tabs defaultValue="loans">
        <TabsList className="mb-4">
          <TabsTrigger value="loans">Loans</TabsTrigger>
          <TabsTrigger value="listings">Listings</TabsTrigger>
          <TabsTrigger value="users">Neighbors</TabsTrigger>
          <TabsTrigger value="automation">Automation</TabsTrigger>
        </TabsList>
        <TabsContent value="loans">
          <AdminLoans />
        </TabsContent>
        <TabsContent value="listings">
          <AdminListings />
        </TabsContent>
        <TabsContent value="users">
          <AdminUsers />
        </TabsContent>
        <TabsContent value="automation">
          <AdminAutomation />
        </TabsContent>
      </Tabs>
    </>
  );
}
