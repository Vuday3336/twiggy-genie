"use client";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { Logo } from "./art";

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** JSON request that throws the server's own message, so every error on screen says what to do. */
export async function send<T = any>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message ?? "Twiggy did not respond. Try again.");
  return data;
}

export function Mark({ type }: { type: string }) {
  const name = type === "nonveg" ? "Non-vegetarian" : type === "egg" ? "Contains egg" : "Vegetarian";
  return <span className={`mark ${type}`} role="img" aria-label={name} title={name} />;
}

export const Tick = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><path d="M2.5 8.5l3.5 3.5 7.5-8" /></svg>
);

export function Bar({ current, children }: { current?: "chat" | "browse" | "orders" | "connect" | "profile"; children?: ReactNode }) {
  const out = async () => {
    await send("/api/auth/logout", "POST");
    location.href = "/";
  };
  return (
    <header className="bar">
      <Link href="/" className="name"><Logo />Twiggy Genie</Link>
      {children}
      <nav className="row" style={{ gap: 2 }}>
        <Link className="btn plain" href="/browse" aria-current={current === "browse" ? "page" : undefined}>Browse</Link>
        <Link className="btn plain" href="/orders" aria-current={current === "orders" ? "page" : undefined}>Orders</Link>
        <Link className="btn plain" href="/connect" aria-current={current === "connect" ? "page" : undefined}>Connect</Link>
        <Link className="btn plain" href="/profile" aria-current={current === "profile" ? "page" : undefined}>Profile</Link>
        <button className={`btn plain ${current === "chat" ? "roomy" : ""}`} onClick={out}>Log out</button>
      </nav>
    </header>
  );
}

// ---------- Profile fields, shared by sign-up, the profile page and group guests ----------
export const DIET_CHOICES = [
  ["veg", "Vegetarian", "veg"],
  ["jain", "Jain", "veg"],
  ["eggetarian", "Eggetarian", "egg"],
  ["nonveg", "Non-veg", "nonveg"],
] as const;
const ALLERGEN_CHOICES = [["peanut", "Peanuts"], ["tree_nut", "Tree nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"], ["egg", "Egg"], ["soy", "Soy"], ["shellfish", "Shellfish"], ["fish", "Fish"]] as const;

export function DietFields({ diet, allergens, onChange }: { diet: string; allergens: string[]; onChange: (v: { diet: string; allergens: string[] }) => void }) {
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="picks">
          {DIET_CHOICES.map(([value, text, mark]) => (
            <label className="pick" key={value}>
              <input type="radio" name="diet" checked={diet === value} onChange={() => onChange({ diet: value, allergens })} />
              <span><Mark type={mark} />{text}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="picks">
          {ALLERGEN_CHOICES.map(([value, text]) => (
            <label className="pick" key={value}>
              <input
                type="checkbox"
                checked={allergens.includes(value)}
                onChange={(e) => onChange({ diet, allergens: e.target.checked ? [...allergens, value] : allergens.filter((a) => a !== value) })}
              />
              <span>{text}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

export interface ProfileForm { city: string; area: string; street: string; diet: string; allergens: string[]; budget: string }
export const profileBody = (p: ProfileForm) => ({ ...p, budget: p.budget ? Number(p.budget) : null });

export function ProfileFields({ value, areas, onChange }: { value: ProfileForm; areas: Record<string, string[]>; onChange: (p: ProfileForm) => void }) {
  const set = (patch: Partial<ProfileForm>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="pair">
        <label className="field">City
          <select value={value.city} onChange={(e) => set({ city: e.target.value, area: areas[e.target.value]![0]! })}>
            {Object.keys(areas).map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="field">Area
          <select value={value.area} onChange={(e) => set({ area: e.target.value })}>
            {areas[value.city]!.map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
      </div>
      <div className="pair">
        <label className="field">Flat and street
          <input value={value.street} onChange={(e) => set({ street: e.target.value })} autoComplete="street-address" maxLength={120} />
        </label>
        <label className="field">Usual budget (₹)
          <input value={value.budget} onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "") })} inputMode="numeric" placeholder="500" />
        </label>
      </div>
      <DietFields diet={value.diet} allergens={value.allergens} onChange={set} />
    </>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn line"
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}
