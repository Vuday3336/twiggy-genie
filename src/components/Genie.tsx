"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage, GenieEvent, TraceStep } from "@/agent/types";
import type { CartView } from "@/core/cart";
import type { OrderView } from "@/core/orders";
import { Burst, Chevrons, Cooking, Scooter } from "./art";
import { Slip } from "./Slip";
import { Bar, Mark, rupees, send } from "./ui";
import { useListening, useSpeaking } from "./voice";

const TOOL_NAMES: Record<string, string> = {
  search_restaurants: "Searched dishes",
  get_menu: "Read the menu",
  add_to_cart: "Added to cart",
  update_cart_item: "Updated the cart",
  clear_cart: "Emptied the cart",
  view_cart: "Looked at the cart",
  preview_order: "Checked the order",
  place_order: "Sent your yes",
  track_order: "Checked the status",
  cancel_order: "Cancelled the order",
  get_usual: "Looked up your usual",
};
const STEPS = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Cooking"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;
const NEWS: Record<string, (o: OrderView) => string> = {
  ACCEPTED: (o) => `${o.restaurant.name} accepted your order.`,
  PREPARING: () => "Your food is being cooked now, so it can no longer be cancelled.",
  OUT_FOR_DELIVERY: () => "Your order is on the way.",
  DELIVERED: () => "Delivered. Enjoy your meal!",
};

function Trace({ steps }: { steps: TraceStep[] }) {
  return (
    <div>
      {steps.map((s) => (
        <details className="trace" key={s.id}>
          <summary>
            <span className={`dot ${s.ok === undefined ? "wait" : s.ok ? "" : "no"}`} />
            <span>{s.ok === false ? `${TOOL_NAMES[s.name] ?? s.name}, refused` : (TOOL_NAMES[s.name] ?? s.name)}{s.summary ? `: ${s.summary}` : ""}</span>
          </summary>
          <pre>{`${s.name}(${JSON.stringify(s.args, null, 1)})${s.ms === undefined ? "" : `\n${s.ms} ms`}`}</pre>
        </details>
      ))}
    </div>
  );
}

function Tracker({ order, onChange }: { order: OrderView; onChange: (o: OrderView) => void }) {
  const [error, setError] = useState("");
  const at = STEPS.findIndex(([s]) => s === order.status);
  const cancelled = order.status === "CANCELLED";
  // Celebrate only what happens while you watch, not every old order when the page reloads.
  const first = useRef(order.status);
  const changed = first.current !== order.status;
  const stamp = cancelled ? "Cancelled" : order.status === "DELIVERED" ? "Delivered" : "";
  return (
    <div className={`track ${cancelled ? "off" : ""}`}>
      {stamp && <span className={`stamp ${changed ? "slam" : ""} ${cancelled ? "void" : ""}`}>{stamp}</span>}
      {changed && order.status === "DELIVERED" && <Burst />}
      <div className="row" style={{ justifyContent: "space-between" }}>
        <b>{order.restaurant.name}</b>
        <span>{rupees(order.total)}</span>
      </div>
      <span className="soft small">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</span>
      {!cancelled && (
        <div className={`route ${order.status === "OUT_FOR_DELIVERY" ? "riding" : ""}`} style={{ "--at": at } as React.CSSProperties} aria-hidden>
          <span className="fill" />
          <span className="rider"><Scooter /></span>
        </div>
      )}
      {!cancelled && (
        <ol aria-label={`Status: ${STEPS[at]?.[1]}`}>
          {STEPS.map(([key, text], i) => <li key={key} className={`${i <= at ? "done" : ""} ${i === at ? "now" : ""}`}>{text}</li>)}
        </ol>
      )}
      {order.can_cancel && (
        <div>
          <button className="btn plain" style={{ marginLeft: -10 }} onClick={() => send(`/api/orders/${order.order_id}/cancel`, "POST").then(onChange, (e) => setError(e.message))}>Cancel order</button>
        </div>
      )}
      {error && <p className="error small" role="alert">{error}</p>}
    </div>
  );
}

interface Props {
  name: string;
  ideas: string[];
  initial: { id: string; messages: ChatMessage[] } | null;
}

export function Genie({ name, ideas, initial }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>(initial?.messages ?? []);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<Record<string, OrderView>>({});
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const conversation = useRef(initial?.id);
  const working = useRef(false);
  const lastStatus = useRef<{ id: string; status: string } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const speech = useSpeaking();
  const speak = speech.speak;

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, cart, busy]);

  const edit = (fn: (m: ChatMessage) => ChatMessage) => setMessages((all) => [...all.slice(0, -1), fn(all.at(-1)!)]);

  const ask = useCallback(async (text: string, confirms?: string) => {
    if (!text.trim() || working.current) return;
    working.current = true;
    setBusy(true);
    setDraft("");
    setMessages((all) => [...all, { role: "user", text }, { role: "assistant", text: "" }]);
    let spoken = "";
    const on = (e: GenieEvent) => {
      switch (e.type) {
        case "start": conversation.current = e.conversation_id; break;
        case "text": spoken += e.delta; edit((m) => ({ ...m, text: m.text + e.delta })); break;
        case "tool_start": edit((m) => ({ ...m, trace: [...(m.trace ?? []), e.step] })); break;
        case "tool_end": edit((m) => ({ ...m, trace: (m.trace ?? []).map((s) => (s.id === e.step.id ? e.step : s)) })); break;
        case "cart": setCart(e.cart); break;
        case "preview": edit((m) => ({ ...m, preview: e.preview })); break;
        case "second_confirmation": edit((m) => ({ ...m, second: { confirmation_id: e.confirmation_id, total: e.total, reasons: e.reasons } })); break;
        case "options": edit((m) => ({ ...m, options: e.options })); break;
        case "quick_replies": edit((m) => ({ ...m, replies: e.replies })); break;
        case "order":
          setOrders((o) => ({ ...o, [e.order.order_id]: e.order }));
          edit((m) => ({ ...m, order_id: e.order.order_id }));
          break;
        case "error": edit((m) => ({ ...m, text: m.text || e.message })); break;
      }
    };
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: text, conversation_id: conversation.current, confirms }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const parts = buffer.split("\n\n");
        buffer = parts.pop()!;
        for (const p of parts) if (p.startsWith("data: ")) on(JSON.parse(p.slice(6)));
      }
    } catch (e) {
      edit((m) => ({ ...m, text: m.text || (e as Error).message || "I lost the connection. Nothing was ordered. Send that again." }));
    }
    speak(spoken);
    working.current = false;
    setBusy(false);
  }, [speak]);

  // Cart and order updates pushed by the server, whoever caused them: this chat, Claude Desktop or a friend.
  useEffect(() => {
    const live = new EventSource("/api/events");
    live.addEventListener("cart", (e) => {
      const next: CartView = JSON.parse(e.data);
      setCart((now) => (now && now.version > next.version ? now : next));
    });
    live.addEventListener("order", (e) => {
      const order: OrderView | null = JSON.parse(e.data);
      if (!order) return;
      setOrders((o) => ({ ...o, [order.order_id]: order }));
      const before = lastStatus.current;
      lastStatus.current = { id: order.order_id, status: order.status };
      if (before?.id === order.order_id && before.status !== order.status && NEWS[order.status] && !working.current) {
        const text = NEWS[order.status]!(order);
        setMessages((all) => [...all, { role: "assistant", text }]);
        speak(text);
      }
    });
    return () => live.close();
  }, [speak]);

  const mic = useListening((text) => void ask(text));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(draft);
  };

  // A preview counts only while the cart is still exactly what was previewed.
  const key = (items: { dish_id: string; added_by: string; quantity: number }[]) => items.map((i) => `${i.dish_id}|${i.added_by}|${i.quantity}`).sort().join();
  const lastPreview = messages.findLast((m) => m.preview)?.preview ?? null;
  const live = lastPreview && cart && key(lastPreview.items) === key(cart.items) ? lastPreview : null;
  const lastAsk = messages.findLast((m) => m.preview || m.second);
  const second = live ? (lastAsk?.second ?? null) : null;

  return (
    <div className="app">
      <Bar current="chat">
        <span className="who">{name}</span>
        <button className="btn plain" aria-pressed={speech.on} onClick={speech.toggle}>{speech.on ? "Voice on" : "Voice off"}</button>
      </Bar>
      <div className="work">
        <main className="talk">
          <div className="log">
            <div className="log-inner" aria-live="polite">
              {!messages.length && (
                <div className="empty">
                  <h1>What are you hungry for, {name}?</h1>
                  <p className="soft">Type it or say it, in English, Hindi or Hinglish.</p>
                  <div className="chips">{ideas.map((i) => <button key={i} className="chip" onClick={() => ask(i)}>{i}</button>)}</div>
                </div>
              )}
              {messages.map((m, i) => {
                const last = i === messages.length - 1;
                if (m.role === "user") return <p className="me" key={i}>{m.text}</p>;
                const order = m.order_id ? orders[m.order_id] : undefined;
                return (
                  <div className={`genie ${last && busy ? "live" : ""}`} key={i}>
                    {m.trace && <Trace steps={m.trace} />}
                    {m.text ? <p className="text">{m.text}</p> : last && busy && !m.trace && <Cooking />}
                    {m.options && (
                      <ul className="options">
                        {m.options.map((o) => (
                          <li key={o.dish_id}>
                            <Mark type={o.veg_type} />
                            <span>{o.name}<br /><span className="soft small">{o.restaurant_name}, {o.eta_minutes} min, spice {o.spice_level}/5</span></span>
                            <span>{rupees(o.price)}</span>
                            <button className="btn line" disabled={busy || !last} onClick={() => ask(`Add ${o.name} from ${o.restaurant_name}`)}>Add</button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {m.preview && (
                      <div className="offer">
                        <b>{m.preview.restaurant.name}</b>
                        <dl>
                          {m.preview.items.map((x) => [<dt key={x.dish_id + x.added_by}>{x.quantity} × {x.name}</dt>, <dd key={`${x.dish_id}${x.added_by}p`}>{rupees(x.line_total)}</dd>])}
                          <dt className="sum">Total</dt><dd className="sum">{rupees(m.preview.total)}</dd>
                        </dl>
                        <p className="soft small">Arrives in about {m.preview.eta_minutes} min at {m.preview.delivery_address}. {m.preview.payment}.</p>
                        {m.preview.warnings.map((w) => <p className="warn" key={w} style={{ margin: 0, background: "var(--steel)" }}>{w}</p>)}
                      </div>
                    )}
                    {(m.preview || m.second) && m === lastAsk && live && (
                      <div className="row">
                        <button className="btn go" disabled={busy} onClick={() => ask("yes", (m.second ?? m.preview)!.confirmation_id)}>{m.second ? `Yes, order for ${rupees(m.second.total)}` : "Place order"}<Chevrons /></button>
                        <span className="soft small">or tell me what to change</span>
                      </div>
                    )}
                    {order && <Tracker order={order} onChange={(o) => setOrders((all) => ({ ...all, [o.order_id]: o }))} />}
                    {m.replies && last && <div className="chips">{m.replies.map((r) => <button key={r} className="chip" disabled={busy} onClick={() => ask(r)}>{r}</button>)}</div>}
                  </div>
                );
              })}
              <div ref={bottom} />
            </div>
          </div>
          <div className="say">
            <form onSubmit={submit}>
              <label className="sr" htmlFor="say">Message Genie</label>
              <input id="say" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={mic.on ? "Listening…" : "Paneer biryani for two under ₹600"} autoComplete="off" maxLength={1000} autoFocus />
              {mic.supported && (
                <button type="button" className={`icon ${mic.on ? "on" : ""}`} onClick={mic.toggle} aria-pressed={mic.on} aria-label={mic.on ? "Stop listening" : "Speak your order"}>
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><rect x="7" y="2" width="6" height="10" rx="3" /><path d="M4 9.5a6 6 0 0 0 12 0M10 15.5V18" /></svg>
                </button>
              )}
              <button className="btn" disabled={busy || !draft.trim()}>Send</button>
            </form>
          </div>
        </main>
        <Slip cart={cart} preview={live} second={second} busy={busy} onCart={setCart} onSay={ask} />
      </div>
    </div>
  );
}
