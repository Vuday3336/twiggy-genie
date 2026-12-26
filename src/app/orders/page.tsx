import { Orders } from "@/components/Orders";
import { Bar } from "@/components/ui";
import { listOrders } from "@/core/orders";
import { requirePageUser } from "@/lib/session";

export const metadata = { title: "Your orders" };

export default async function Page() {
  const user = await requirePageUser();
  return <><Bar current="orders" /><Orders initial={await listOrders(user.id, 20)} /></>;
}
