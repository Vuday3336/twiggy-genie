import { latestConversation } from "@/agent/genie";
import { cuisinesForNow } from "@/agent/intent";
import { search } from "@/core/catalog";
import { usual } from "@/core/orders";
import { Genie } from "@/components/Genie";
import { Welcome } from "@/components/Welcome";
import { areaNames, currentUser } from "@/lib/session";

export default async function Home() {
  const user = await currentUser();
  if (!user) return <Welcome areas={areaNames} />;
  const found = await search(user, { limit: 20 });
  const available = new Set(found.restaurants.map((r) => r.cuisine));
  const [now] = cuisinesForNow().filter((c) => available.has(c));
  const [usualDish] = await usual(user);
  const ideas = [
    "Order something spicy under ₹300 in 30 minutes",
    ...(now ? [`Show me the best ${now === "Desserts" ? "desserts" : `${now} food`} near me`] : []),
    "Kuch halka khana hai, zyada teekha nahi",
    ...(usualDish ? ["Get me my usual"] : []),
  ];
  return <Genie name={user.name.split(" ")[0]!} ideas={ideas} initial={await latestConversation(user.id)} />;
}
