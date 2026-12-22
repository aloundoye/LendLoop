import { ExplorePage } from "@/features/explore/explore-page";

export const metadata = { title: "Explore tools" };

// Rendered only once the session is confirmed (see ViewerGate), so it is
// exempt from instant-navigation validation.
export const instant = false;

export default function Page() {
  return <ExplorePage />;
}
