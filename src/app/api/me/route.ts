import { getUser, updateProfile, type User } from "@/core/auth";
import { body, profileSchema, requireBrowser, requireUser, route } from "@/lib/http";

const view = ({ name, email, city, address, diet, allergens, budget }: User) => ({ name, email, city, address, diet, allergens, budget });

export const GET = route(async (req) => view(await requireUser(req)));

export const PUT = route(async (req) => {
  const user = await requireBrowser(req);
  await updateProfile(user.id, await body(req, profileSchema));
  return view(await getUser(user.id));
});
