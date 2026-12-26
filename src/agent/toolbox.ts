import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CartView } from "@/core/cart";
import type { OrderView, Preview } from "@/core/orders";
import { createMcpServer } from "@/mcp/server";
import { applyLedger } from "./intent";
import type { ConversationState, DishOption, TraceStep } from "./types";

export interface ToolResult {
  ok: boolean;
  data: any;
  step: TraceStep;
}

/**
 * Genie's only way to act: a real MCP client connected to the same server external assistants use (over an
 * in-memory transport, so no network hop). It applies the user's stated constraints and tracks what changed.
 */
export class Toolbox {
  cart!: CartView;
  cartChanged = false;
  preview: Preview | null = null;
  order: OrderView | null = null;
  options: DishOption[] = [];
  readonly trace: TraceStep[] = [];
  readonly results = new Map<string, ToolResult>();

  private constructor(
    private client: Client,
    private state: ConversationState,
  ) {}

  static async open(userId: string, state: ConversationState) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(userId).connect(serverSide);
    const client = new Client({ name: "genie", version: "1.0.0" });
    await client.connect(clientSide);
    const box = new Toolbox(client, state);
    box.cart = ((await client.callTool({ name: "view_cart", arguments: {} })) as any).structuredContent;
    return box;
  }

  async listTools() {
    return (await this.client.listTools()).tools;
  }

  close() {
    return this.client.close();
  }

  async run(name: string, rawArgs: Record<string, unknown> = {}, id = `call_${this.trace.length + 1}`): Promise<ToolResult> {
    const args = applyLedger(name, rawArgs, this.state.ledger);
    const started = Date.now();
    const res: any = await this.client.callTool({ name, arguments: args });
    const ok = !res.isError;
    let data: any;
    try {
      data = JSON.parse(res.content[0].text);
    } catch {
      data = { error: { code: "INVALID_ARGUMENTS", message: res.content?.[0]?.text ?? "Tool failed." } }; // schema rejection
    }
    const step: TraceStep = { id, name, args, ok, ms: Date.now() - started, summary: summarise(name, ok, data) };
    this.trace.push(step);
    if (ok) this.remember(name, data);
    const result = { ok, data, step };
    this.results.set(id, result);
    return result;
  }

  private remember(name: string, data: any) {
    if (name === "add_to_cart" || name === "update_cart_item" || name === "clear_cart") {
      this.cart = data;
      this.cartChanged = true;
      this.preview = null; // any edit voids an earlier preview
    }
    if (name === "preview_order") this.preview = data;
    if (name === "place_order" && data.order) this.order = data.order;
    if (name === "track_order" || name === "cancel_order") this.order = data;
    if (name === "search_restaurants") {
      const found = data.restaurants.flatMap((r: any) => r.matching_dishes.slice(0, 2).map((d: any) => ({ ...d, restaurant_name: r.name })));
      const seen = new Set<string>();
      const distinct = (found.length ? found : data.alternatives).filter((d: any) => {
        const key = `${d.name}|${d.restaurant_name}`;
        return seen.has(key) ? false : (seen.add(key), true);
      });
      this.options = distinct.slice(0, 5).map((d: any) => ({
        dish_id: d.id,
        name: d.name,
        price: d.price,
        eta_minutes: d.eta_minutes,
        spice_level: d.spice_level,
        veg_type: d.veg_type,
        restaurant_name: d.restaurant_name,
      }));
    }
  }
}

function summarise(name: string, ok: boolean, d: any): string {
  if (!ok) return d.error.message;
  switch (name) {
    case "search_restaurants": {
      const hidden = d.hidden_for_safety.count ? `, ${d.hidden_for_safety.count} hidden for safety` : "";
      return `${d.total_matches} matching dishes${hidden}`;
    }
    case "get_menu":
      return `${d.dishes.filter((x: any) => x.orderable).length} of ${d.dishes.length} dishes orderable`;
    case "preview_order":
      return `₹${d.total}, ${d.checks.length} checks passed`;
    case "place_order":
      return d.status === "placed" ? `order ${d.order.order_id} placed` : "a second yes is needed";
    case "track_order":
    case "cancel_order":
      return d.status.toLowerCase().replace(/_/g, " ");
    case "get_usual":
      return `${d.usual.length} usual dishes`;
    default:
      return d.items.length ? `${d.item_count} in cart, ₹${d.total}` : "Cart is empty";
  }
}
