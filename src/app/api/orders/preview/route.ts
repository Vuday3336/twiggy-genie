import { previewOrder } from "@/core/orders";
import { requireUser, route } from "@/lib/http";

export const POST = route(async (req) => previewOrder((await requireUser(req)).id));
