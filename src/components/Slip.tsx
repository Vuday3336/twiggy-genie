"use client";
import { useState } from "react";
import type { CartView } from "@/core/cart";
import type { Preview } from "@/core/orders";
import { Chevrons, Count } from "./art";
import { CopyButton, rupees, send, Tick } from "./ui";

interface Props {
  cart: CartView | null;
  /** The preview that still matches this cart, if any. */
  preview: Preview | null;
  second: { confirmation_id: string; total: number; reasons: string[] } | null;
  busy: boolean;
  onCart: (c: CartView) => void;
  onSay: (text: string, confirms?: string) => void;
}

export function Slip({ cart, preview, second, busy, onCart, onSay }: Props) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");

  const change = async (dish_id: string, quantity: number, added_by: string) => {
    setError("");
    try {
      onCart(await send("/api/cart", "PATCH", { dish_id, quantity, added_by }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const share = async () => {
    setError("");
    try {
      setInvite(location.origin + (await send("/api/group", "POST")).path);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const empty = !cart?.items.length;
  return (
    <aside className={`side ${open ? "open" : ""}`} aria-label="Your order slip">
      <button className="slip-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span key={cart?.item_count ?? 0} className="bump">{empty ? "Your slip is empty" : `${cart.item_count} on your slip`}</span>
        <span>{empty ? "" : rupees(cart.total)}</span>
      </button>
      <div className="slip">
        {empty ? (
          <>
            <div className="slip-head"><h2>Your slip</h2></div>
            <p style={{ padding: "14px 0" }}>Ask Genie for a dish and it lands here, with every safety check it passed.</p>
          </>
        ) : (
          <>
            <div className="slip-head"><h2>{cart.restaurant!.name}</h2><span>{cart.eta_minutes} min</span></div>
            <ul className="slip-lines">
              {cart.items.map((i) => (
                <li key={i.dish_id + i.added_by}>
                  <span>{i.name}</span>
                  <span className="stepper">
                    <button aria-label={`One less ${i.name}`} disabled={busy} onClick={() => change(i.dish_id, i.quantity - 1, i.added_by)}>−</button>
                    <b key={i.quantity} className="bump">{i.quantity}</b>
                    <button aria-label={`One more ${i.name}`} disabled={busy} onClick={() => change(i.dish_id, i.quantity + 1, i.added_by)}>+</button>
                  </span>
                  <span><Count value={i.line_total} /></span>
                  {i.added_by && <span className="by">Added by {i.added_by}</span>}
                </li>
              ))}
            </ul>
            <div className="slip-total"><span>Total</span><span><Count value={cart.total} /></span></div>
            {preview && (
              <ul className="checks" aria-label="Safety checks">
                {preview.checks.map((c) => <li key={c.rule}><Tick /><span>{c.detail}</span></li>)}
              </ul>
            )}
            {(second?.reasons ?? preview?.warnings ?? []).map((w) => <p className="warn" key={w}>{w}</p>)}
            {error && <p className="error small" role="alert">{error}</p>}
            {preview ? (
              <button className="btn go wide" disabled={busy} onClick={() => onSay("yes", (second ?? preview).confirmation_id)}>
                {second ? `Yes, order for ${rupees(second.total)}` : "Place order"}<Chevrons />
              </button>
            ) : (
              <button className="btn go wide" disabled={busy} onClick={() => onSay("Review my order")}>Review order</button>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              {invite ? <CopyButton text={invite} label="Copy invite link" /> : <button className="btn plain" onClick={share}>Invite friends to add</button>}
            </div>
            {invite && <p className="small soft">Friends can add dishes for 3 hours. Only you can place the order.</p>}
          </>
        )}
      </div>
    </aside>
  );
}
