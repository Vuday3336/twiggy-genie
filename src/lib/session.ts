import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { userForToken } from "@/core/auth";
import { AREAS } from "@/core/geo";
import { SESSION_COOKIE } from "./http";

export async function currentUser() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? userForToken(token, "web") : null;
}
export async function requirePageUser() {
  return (await currentUser()) ?? redirect("/");
}
export const areaNames = Object.fromEntries(Object.entries(AREAS).map(([city, areas]) => [city, Object.keys(areas)]));
