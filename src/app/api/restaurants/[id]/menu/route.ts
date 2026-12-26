import { menu } from "@/core/catalog";
import { requireUser, route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };
export const GET = route<Ctx>(async (req, { params }) => menu(await requireUser(req), (await params).id));
