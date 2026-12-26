import type { CartView } from "@/core/cart";
import type { OrderView, Preview } from "@/core/orders";
import type { Ledger } from "./intent";

export interface DishOption {
  dish_id: string;
  name: string;
  price: number;
  eta_minutes: number;
  spice_level: number;
  veg_type: string;
  restaurant_name: string;
}
export interface TraceStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  ms?: number;
  summary?: string;
}
export type Mode = "code" | "llm" | "basic";

/** What the server streams to the browser and to the eval script, one JSON object per SSE event. */
export type GenieEvent =
  | { type: "start"; conversation_id: string }
  | { type: "text"; delta: string }
  | { type: "tool_start"; step: TraceStep }
  | { type: "tool_end"; step: TraceStep }
  | { type: "cart"; cart: CartView }
  | { type: "preview"; preview: Preview }
  | { type: "second_confirmation"; confirmation_id: string; total: number; reasons: string[] }
  | { type: "order"; order: OrderView }
  | { type: "options"; options: DishOption[] }
  | { type: "quick_replies"; replies: string[] }
  | { type: "error"; message: string }
  | { type: "done"; mode: Mode; model: string | null; ms: number; tool_calls: number; input_tokens: number; output_tokens: number; cost_usd: number };

/** One stored chat message; the UI re-renders from this, the model only ever sees role and text. */
export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  trace?: TraceStep[];
  preview?: Preview;
  second?: { confirmation_id: string; total: number; reasons: string[] };
  order_id?: string;
  options?: DishOption[];
  replies?: string[];
}

export interface ConversationState {
  turn: number;
  ledger: Ledger;
  asked: boolean;
  /** The latest preview and the turn that showed it; the only thing a "yes" can turn into an order. */
  pending: { confirmation_id: string; turn: number } | null;
  options: DishOption[];
}
