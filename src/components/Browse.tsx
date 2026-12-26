"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CartView } from "@/core/cart";
import { Count } from "./art";
import { Mark, rupees, send } from "./ui";

const CUISINES = ["South Indian", "North Indian", "Biryani", "Street Food", "Chinese", "Seafood", "Healthy", "Desserts"];
const SORTS = [["best", "Best match"], ["rating", "Top rated"], ["eta", "Fastest"], ["price", "Cheapest"]] as const;

interface Dish { id: string; name: string; price: number; veg_type: string; spice_level: number; rating: number; eta_minutes: number; orderable?: boolean; blocked_because?: string[] }
interface Place { id: string; name: string; cuisine: string; rating: number; is_open: boolean; open_hours: string; travel_minutes: number; distance_km: number; matching_dishes: Dish[]; more_matches: number }
interface Found { restaurants: Place[]; hidden_for_safety: { count: number }; total_matches: number }

/** The menu the ordinary way: pick a place, tap a dish. Every add goes through the same checks as Genie and MCP. */
export function Browse({ city, initialCart }: { city: string; initialCart: CartView }) {
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<string>("best");
  const [found, setFound] = useState<Found | null>(null);
  const [open, setOpen] = useState("");
  const [menu, setMenu] = useState<Dish[] | null>(null);
  const [cart, setCart] = useState(initialCart);
  const [note, setNote] = useState<{ text: string; retry?: string } | null>(null);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    const wait = setTimeout(async () => {
      const q = new URLSearchParams({ limit: "20", sort, include_closed: "true" });
      if (cuisine) q.set("cuisine", cuisine);
      if (query.trim()) q.set("query", query.trim());
      try {
        setFound(await send(`/api/restaurants?${q}`));
      } catch (e) {
        setNote({ text: (e as Error).message });
      }
    }, query ? 300 : 0);
    return () => clearTimeout(wait);
  }, [cuisine, query, sort]);

  const toggle = async (id: string) => {
    setMenu(null);
    if (open === id) return setOpen("");
    setOpen(id);
    try {
      setMenu((await send(`/api/restaurants/${id}/menu`)).dishes);
    } catch (e) {
      setNote({ text: (e as Error).message });
    }
  };

  const add = async (dishId: string, replace = false) => {
    setBusy(dishId);
    setNote(null);
    try {
      setCart(await send("/api/cart", "POST", { dish_id: dishId, replace_cart: replace || undefined }));
    } catch (e) {
      // The usual reason is a slip already started at another kitchen: offer to start over here.
      const elsewhere = cart.items.length > 0 && cart.restaurant?.id !== open;
      setNote(elsewhere ? { text: `Your slip already has dishes from ${cart.restaurant?.name}, and one order comes from one kitchen.`, retry: dishId } : { text: (e as Error).message });
    }
    setBusy("");
  };

  const inCart = (id: string) => cart.items.find((i) => i.dish_id === id)?.quantity ?? 0;

  return (
    <main className="page browse">
      <div>
        <h1>Kitchens in {city}</h1>
        <p className="soft" style={{ marginTop: 8 }}>Dishes that break your diet or allergies are shown greyed out with the reason, and cannot be added.</p>
      </div>

      <div className="filters">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a dish or a kitchen" aria-label="Search a dish or a kitchen" />
        <div className="chips" role="group" aria-label="Cuisine">
          <button className={`chip ${cuisine === "" ? "on" : ""}`} aria-pressed={cuisine === ""} onClick={() => setCuisine("")}>All</button>
          {CUISINES.map((c) => <button key={c} className={`chip ${cuisine === c ? "on" : ""}`} aria-pressed={cuisine === c} onClick={() => setCuisine(c)}>{c}</button>)}
        </div>
        <label className="sort">Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value)}>{SORTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        </label>
      </div>

      {note && (
        <p className="warn" role="alert">
          {note.text}
          {note.retry && <button className="btn line" style={{ marginLeft: 10 }} onClick={() => add(note.retry!, true)}>Empty my slip and add it</button>}
        </p>
      )}

      {!found ? (
        <div className="skel wide" aria-label="Loading kitchens"><i /><i /><i /></div>
      ) : !found.restaurants.length ? (
        <p className="sheet">Nothing matches that. Try another word or cuisine{found.hidden_for_safety.count ? `; ${found.hidden_for_safety.count} dishes were left out because they break your diet or allergies` : ""}.</p>
      ) : (
        <ul className="places" key={`${cuisine}|${sort}`}>
          {found.restaurants.map((r) => (
            <li key={r.id} className={`sheet place ${open === r.id ? "open" : ""}`}>
              <button className="place-head" aria-expanded={open === r.id} onClick={() => toggle(r.id)}>
                <span>
                  <b>{r.name}</b>
                  <span className="soft small">{r.cuisine} · ★ {r.rating} · {r.distance_km} km · about {r.travel_minutes} min away</span>
                  <span className="small taste">{r.matching_dishes.slice(0, 3).map((d) => d.name).join(", ")}{r.more_matches ? ` and ${r.more_matches} more` : ""}</span>
                </span>
                <span className={`pill ${r.is_open ? "" : "shut"}`}>{r.is_open ? "Open" : "Closed"}</span>
              </button>
              {open === r.id && (
                !menu ? <div className="skel wide" aria-label="Loading menu"><i /><i /><i /></div> : (
                  <ul className="menu dishes">
                    {menu.map((d) => {
                      const n = inCart(d.id);
                      return (
                        <li key={d.id} className={d.orderable ? "" : "blocked"}>
                          <Mark type={d.veg_type} />
                          <span>
                            {d.name}
                            <span className="soft small"> · ★ {d.rating} · {d.eta_minutes} min{d.spice_level >= 3 ? " · spicy" : ""}</span>
                            {!d.orderable && <span className="small why">{d.blocked_because?.[0] ?? (r.is_open ? "Not available to you" : "This kitchen is closed right now")}</span>}
                          </span>
                          <span>{rupees(d.price)}</span>
                          <button className="btn line" disabled={!d.orderable || busy === d.id} onClick={() => add(d.id)}>
                            {n ? <span key={n} className="bump">Add another ({n})</span> : "Add"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </li>
          ))}
        </ul>
      )}

      {cart.items.length > 0 && (
        <div className="tray" role="status">
          <span><b>{cart.item_count} on your slip</b> from {cart.restaurant?.name}</span>
          <b><Count value={cart.total} /></b>
          <Link className="btn go" href="/">Review and order</Link>
        </div>
      )}
    </main>
  );
}
