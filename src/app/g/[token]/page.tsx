import { Group } from "@/components/Group";

export const metadata = { title: "Group order on Twiggy", robots: "noindex" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <Group token={(await params).token} />;
}
