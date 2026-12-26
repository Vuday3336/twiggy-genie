import Link from "next/link";
import { connection } from "next/server";
import { Plate } from "@/components/art";

export default async function NotFound() {
  // Rendered per request so its scripts get the page's Content-Security-Policy nonce.
  await connection();
  return (
    <main className="lost">
      <Plate />
      <h1>This page isn't on the menu</h1>
      <p className="soft">The link may be old, or the group order it pointed to has closed.</p>
      <Link className="btn go" href="/">Back to Twiggy Genie</Link>
    </main>
  );
}
