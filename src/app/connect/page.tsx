import { headers } from "next/headers";
import { Connect } from "@/components/Connect";
import { Bar } from "@/components/ui";
import { requirePageUser } from "@/lib/session";

export default async function Page() {
  await requirePageUser();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host")!;
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.)/.test(host) ? "http" : "https");
  return <><Bar current="connect" /><Connect endpoint={`${proto}://${host}/mcp`} /></>;
}
