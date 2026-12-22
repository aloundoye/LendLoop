import { MyListingsPage } from "@/features/listings/my-listings-page";

export const metadata = { title: "My listings" };

// Rendered only once the session is confirmed (see ViewerGate), so it is
// exempt from instant-navigation validation.
export const instant = false;

export default function Page() {
  return <MyListingsPage />;
}
