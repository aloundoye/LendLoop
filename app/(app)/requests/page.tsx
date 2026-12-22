import { MyRequestsPage } from "@/features/loans/my-requests-page";

export const metadata = { title: "My requests" };

// Rendered only once the session is confirmed (see ViewerGate), so it is
// exempt from instant-navigation validation.
export const instant = false;

export default function Page() {
  return <MyRequestsPage />;
}
