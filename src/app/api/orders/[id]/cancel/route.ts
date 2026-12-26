import { cancelOrder } from "@/core/orders";
import { requireUser, route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };
export const POST = route<Ctx>(async (req, { params }) => cancelOrder((await requireUser(req)).id, (await params).id));
