import { IncomingPage } from "@/features/loans/incoming-page";

export const metadata = { title: "Incoming requests" };

// Rendered only once the session is confirmed (see ViewerGate), so it is
// exempt from instant-navigation validation.
export const instant = false;

export default function Page() {
  return <IncomingPage />;
}
