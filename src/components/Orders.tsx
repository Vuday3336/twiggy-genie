"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { OrderView } from "@/core/orders";
import { rupees, send } from "./ui";

const WORDS: Record<string, string> = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Cooking", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered", CANCELLED: "Cancelled" };
const active = (o: OrderView) => o.status !== "DELIVERED" && o.status !== "CANCELLED";
// India time on both server and browser, so the first paint and the hydrated page agree.
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Past and current orders. "Order again" refills the slip through the normal checks, so today's rules still apply. */
export function Orders({ initial }: { initial: OrderView[] }) {
  const [orders, setOrders] = useState(initial);
  const [note, setNote] = useState<{ id: string; text: string; done?: boolean } | null>(null);
  const [busy, setBusy] = useState("");

  const anyActive = orders.some(active);
  useEffect(() => {
    if (!anyActive) return;
    const tick = setInterval(async () => {
      try {
        setOrders((await send("/api/orders")).orders);
      } catch { /* the next tick tries again */ }
    }, 4000);
    return () => clearInterval(tick);
  }, [anyActive]);

  const again = async (o: OrderView) => {
    setBusy(o.order_id);
    setNote(null);
    const failed: string[] = [];
    let added = 0;
    for (const item of o.items) {
      try {
        await send("/api/cart", "POST", { dish_id: item.dish_id, quantity: item.quantity, replace_cart: added === 0 || undefined });
        added++;
      } catch (e) {
        failed.push(`${item.name}: ${(e as Error).message}`);
      }
    }
    setBusy("");
    if (added && !failed.length) return void (location.href = "/");
    setNote({ id: o.order_id, done: added > 0, text: failed.join(" ") });
  };

  const cancel = async (o: OrderView) => {
    setBusy(o.order_id);
    try {
      const updated: OrderView = await send(`/api/orders/${o.order_id}/cancel`, "POST");
      setOrders((list) => list.map((x) => (x.order_id === updated.order_id ? updated : x)));
    } catch (e) {
      setNote({ id: o.order_id, text: (e as Error).message });
    }
    setBusy("");
  };

  return (
    <main className="page">
      <div>
        <h1>Your orders</h1>
        <p className="soft" style={{ marginTop: 8 }}>Ordering again refills your slip and checks every dish against your profile as it is today.</p>
      </div>
      {!orders.length ? (
        <div className="sheet">
          <p>No orders yet. Your first one will show up here, with its live status.</p>
          <p style={{ marginTop: 12 }}><Link className="btn" href="/">Ask Genie</Link> <Link className="btn line" href="/browse">Browse kitchens</Link></p>
        </div>
      ) : (
        <ul className="past">
          {orders.map((o) => (
            <li key={o.order_id} className="sheet">
              <div className="past-head">
                <span><b>{o.restaurant.name}</b><span className="soft small">{when(o.placed_at)} · {o.order_id}</span></span>
                <span key={o.status} className={`pill bump ${o.status === "CANCELLED" ? "shut" : active(o) ? "live" : ""}`}>{WORDS[o.status]}</span>
              </div>
              <ul className="past-items">
                {o.items.map((i) => <li key={i.dish_id + i.added_by}><span>{i.quantity} × {i.name}{i.added_by ? ` (${i.added_by})` : ""}</span><span>{rupees(i.unit_price * i.quantity)}</span></li>)}
                <li className="sum"><span>Total</span><span>{rupees(o.total)}</span></li>
              </ul>
              {note?.id === o.order_id && (
                <p className="warn" role="alert">
                  {note.text}
                  {note.done && <> The rest is on your slip. <Link href="/">Review it</Link></>}
                </p>
              )}
              <div className="row">
                <button className="btn" disabled={busy === o.order_id} onClick={() => again(o)}>Order again</button>
                {o.can_cancel && <button className="btn plain dark" disabled={busy === o.order_id} onClick={() => cancel(o)}>Cancel order</button>}
                <span className="soft small">Ordering again replaces what is on your slip.</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
