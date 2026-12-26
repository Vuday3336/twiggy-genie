"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DietFields, Mark, rupees, send } from "./ui";

interface View {
  host_name: string;
  restaurant: { name: string; cuisine: string; rating: number };
  items: { name: string; quantity: number; added_by: string }[];
  dishes: { id: string; name: string; price: number; veg_type: string; spice_level: number; allergens: string[] }[];
}

export function Group({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [guest, setGuest] = useState({ name: "", diet: "veg", allergens: [] as string[] });
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const call = useCallback(
    async (body?: object) => {
      setError("");
      try {
        setView(await send(`/api/group/${token}`, body ? "POST" : "GET", body));
        return true;
      } catch (e) {
        setError((e as Error).message);
        return false;
      }
    },
    [token],
  );
  useEffect(() => void call(), [call]);

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (await call({ guest })) setJoined(true);
  };
  const add = async (d: View["dishes"][number]) => {
    if (await call({ guest, dish_id: d.id })) setNote(`${d.name} is on ${view!.host_name}'s slip.`);
  };

  if (!view) return <main className="page">{error ? <><h1>This group order isn't open</h1><p>{error}</p></> : <p className="soft">Opening the group order…</p>}</main>;
  return (
    <main className="page" style={{ width: "min(1040px, 100%)" }}>
      <div>
        <h1>Add to {view.host_name}'s order</h1>
        <p className="soft" style={{ marginTop: 8 }}>{view.restaurant.name}, {view.restaurant.cuisine}, rated {view.restaurant.rating}. {view.host_name} reviews and places the order.</p>
      </div>
      <div className="group">
        {joined ? (
          <section>
            <p className="soft">Showing dishes that fit both of you. {note && <b role="status">{note}</b>}</p>
            {error && <p className="error" role="alert">{error}</p>}
            {!view.dishes.length && <p>Nothing on this menu fits both of you.</p>}
            <ul className="sheet menu">
              {view.dishes.map((d) => (
                <li key={d.id}>
                  <Mark type={d.veg_type} />
                  <span>{d.name}<br /><span className="soft small">Spice {d.spice_level}/5{d.allergens.length ? `, contains ${d.allergens.join(", ").replace(/_/g, " ")}` : ""}</span></span>
                  <span>{rupees(d.price)}</span>
                  <button className="btn line" onClick={() => add(d)}>Add</button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <form className="form" onSubmit={join}>
            <label className="field">Your name<input required value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} maxLength={24} /></label>
            <DietFields diet={guest.diet} allergens={guest.allergens} onChange={(v) => setGuest({ ...guest, ...v })} />
            {error && <p className="error" role="alert">{error}</p>}
            <div><button className="btn">See dishes I can eat</button></div>
          </form>
        )}
        <div className="slip">
          <div className="slip-head"><h2>{view.host_name}'s slip</h2></div>
          <ul className="slip-lines">
            {view.items.map((i, n) => <li key={n} style={{ gridTemplateColumns: "1fr auto" }}><span>{i.name}</span><b>× {i.quantity}</b>{i.added_by && <span className="by">Added by {i.added_by}</span>}</li>)}
          </ul>
        </div>
      </div>
    </main>
  );
}
