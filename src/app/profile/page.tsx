import { Profile } from "@/components/Profile";
import { Bar } from "@/components/ui";
import { areaNames, requirePageUser } from "@/lib/session";

export default async function Page() {
  const u = await requirePageUser();
  // The address is stored as "street, area, city"; split it back for the form.
  const parts = u.address.split(", ");
  const initial = { city: u.city, area: parts.at(-2)!, street: parts.slice(0, -2).join(", "), diet: u.diet, allergens: u.allergens, budget: u.budget ? String(u.budget) : "" };
  return <><Bar current="profile" /><Profile initial={initial} areas={areaNames} /></>;
}
