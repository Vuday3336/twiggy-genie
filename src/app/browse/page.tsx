import { Browse } from "@/components/Browse";
import { Bar } from "@/components/ui";
import { viewCart } from "@/core/cart";
import { requirePageUser } from "@/lib/session";

export const metadata = { title: "Browse" };

export default async function Page() {
  const user = await requirePageUser();
  return <><Bar current="browse" /><Browse city={user.city} initialCart={await viewCart(user)} /></>;
}
