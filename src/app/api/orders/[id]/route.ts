import { trackOrder } from "@/core/orders";
import { requireUser, route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };
export const GET = route<Ctx>(async (req, { params }) => trackOrder((await requireUser(req)).id, (await params).id));
