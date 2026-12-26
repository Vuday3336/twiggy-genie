import { createGroupLink } from "@/core/group";
import { requireUser, route } from "@/lib/http";

export const POST = route(async (req) => ({ path: `/g/${await createGroupLink((await requireUser(req)).id)}` }));
