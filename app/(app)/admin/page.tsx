import { AdminPage } from "@/features/admin/admin-page";

export const metadata = { title: "Administration" };

// Rendered only once the session is confirmed (see ViewerGate), so it is
// exempt from instant-navigation validation.
export const instant = false;

export default function Page() {
  return <AdminPage />;
}
