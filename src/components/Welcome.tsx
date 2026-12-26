"use client";
import { useEffect, useState, type FormEvent } from "react";
import { calm, Garnish, Logo, Plate, Stat, Ticker, Typed, useSeen } from "./art";
import { ProfileFields, profileBody, send, Tick, type ProfileForm } from "./ui";

export function Welcome({ areas }: { areas: Record<string, string[]> }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<ProfileForm>({ city: "Bengaluru", area: "MG Road", street: "", diet: "veg", allergens: [], budget: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [printed, setPrinted] = useState(false); // the slip prints once the request has been typed

  const go = async (url: string, body: object) => {
    setBusy(true);
    setError("");
    try {
      await send(url, "POST", body);
      location.href = "/";
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void (mode === "signup" ? go("/api/auth/signup", { name, email, password, profile: profileBody(profile) }) : go("/api/auth/login", { email, password }));
  };

  const toForm = (next: "signup" | "login") => {
    setMode(next);
    setError("");
    document.getElementById("join")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // The hero leans toward the pointer. Written straight to CSS so React does not re-render on every move.
  const lean = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const box = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", String(((e.clientX - box.left) / box.width) * 2 - 1));
    e.currentTarget.style.setProperty("--my", String(((e.clientY - box.top) / box.height) * 2 - 1));
  };
  const level = (e: React.PointerEvent<HTMLElement>) => {
    e.currentTarget.style.setProperty("--mx", "0");
    e.currentTarget.style.setProperty("--my", "0");
  };

  return (
    <div className="landing">
    <header className="bar top">
      <a href="#top" className="name"><Logo />Twiggy Genie</a>
      <nav className="row" style={{ gap: 2 }}>
        <a className="btn plain wide-only" href="#how">How it works</a>
        <a className="btn plain wide-only" href="#safe">Safety</a>
        <a className="btn plain wide-only" href="#assistants">For assistants</a>
        <button className="btn plain" type="button" onClick={() => toForm("login")}>Log in</button>
        <button className="btn go" type="button" onClick={() => toForm("signup")}>Sign up</button>
      </nav>
    </header>
    <main className="welcome" id="top">
      <section className="pitch" onPointerMove={lean} onPointerLeave={level}>
        <Garnish />
        <h1>Say what you want to eat</h1>
        <p>Genie finds it, checks every dish against your diet and allergies, and shows you the slip. Nothing is ordered until you say yes.</p>
        <p className="said"><Typed text="Something spicy under ₹300, here in 30 minutes. No peanuts, I'm vegetarian." onDone={() => setPrinted(true)} /></p>
        <div className={`scene ${printed ? "printed" : "waiting"}`}>
        <div className="slip" aria-hidden>
          <div className="slip-head"><h2>Sweet Corner 85</h2><span>24 min</span></div>
          <ul className="slip-lines"><li><span>Mysore Masala Dosa</span><span>× 1</span><span>₹272</span></li></ul>
          <ul className="checks" style={{ marginBottom: 0 }}>
            {["No labelled peanuts in any dish", "Every dish fits a vegetarian diet", "₹272 of your ₹300 limit"].map((t) => <li key={t}><Tick />{t}</li>)}
          </ul>
        </div>
        <Plate />
        </div>
      </section>
      <section className="join" id="join">
        <div className="join-inner">
          <div className="or">
            <button className="btn go wide" type="button" disabled={busy} onClick={() => go("/api/auth/demo", {})}>Try it without an account</button>
            <p className="soft small">You get a fresh demo user: vegetarian, allergic to peanuts, in Bengaluru, ₹500 budget.</p>
          </div>
          <h2>{mode === "signup" ? "Create your account" : "Welcome back"}</h2>
          <form className="form" onSubmit={submit}>
            {mode === "signup" && <label className="field">Name<input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>}
            <div className="pair">
              <label className="field">Email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
              <label className="field">Password
                <input required type="password" minLength={mode === "signup" ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} />
              </label>
            </div>
            {mode === "signup" && <ProfileFields value={profile} areas={areas} onChange={setProfile} />}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn wide" disabled={busy}>{mode === "signup" ? "Create account" : "Log in"}</button>
          </form>
          <button className="btn plain" type="button" onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(""); }}>
            {mode === "signup" ? "I already have an account" : "Create an account instead"}
          </button>
        </div>
      </section>
    </main>

    <Ticker items={["South Indian", "Biryani", "North Indian", "Street Food", "Chinese", "Seafood", "Healthy", "Desserts", "Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]} />

    <section className="band white figures" aria-label="Twiggy in numbers">
      <div className="band-inner">
        <Stat value={3000} label="dishes, each one checked before it can reach your cart" />
        <Stat value={120} label="kitchens across six cities" />
        <Stat value={40} label="of 40 test orders placed correctly" />
        <Stat value={0} label="unsafe dishes ordered in testing" />
      </div>
    </section>

    <section className="band" id="how">
      <div className="band-inner">
        <h2>Three steps, and the last one is always yours</h2>
        <ol className="steps">
          <li><h3>Say it</h3><p>Type or speak, in English, Hindi or Hinglish. "Kuch teekha, 300 ke andar" works as well as "something spicy under ₹300".</p></li>
          <li><h3>Read the slip</h3><p>Genie picks a dish and shows the total, the delivery time and every check it passed: allergies, diet, budget, and whether the kitchen is open.</p></li>
          <li><h3>Say yes</h3><p>Nothing is ordered before that. Above ₹2,000, or above your own budget, Genie asks a second time. Then you watch the order arrive.</p></li>
        </ol>
      </div>
    </section>

    <section className="band white" id="safe">
      <div className="band-inner split">
        <div className="copy">
          <h2>It can say no to you, and to itself</h2>
          <p>Your allergies and diet are checked by the ordering system, not by the chatbot. A dish that breaks them cannot enter your cart, whoever asks: you in a hurry, a friend on a group link, or an assistant that got confused.</p>
          <ul className="checks">
            <li><Tick />Every dish is checked when it is added, at preview and again at the moment of ordering</li>
            <li><Tick />Something you mention mid-chat, like "no dairy", applies to what is already in the cart</li>
            <li><Tick />Text written by restaurants never reaches the assistant, so a menu cannot give it orders</li>
            <li><Tick />If the cart changes after you saw it, your yes no longer counts</li>
          </ul>
        </div>
        <Refusal />
      </div>
    </section>

    <section className="band dark" id="assistants">
      <div className="band-inner split">
        <div className="copy">
          <h2>Order from the assistant you already use</h2>
          <p>Twiggy speaks MCP, so Claude, Cursor and other assistants can search, fill your cart and ask for your yes. They get a token you create and can revoke, and the same rules apply to them as to Genie.</p>
          <p className="tags">{["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"].map((t) => <code key={t}>{t}</code>)}</p>
        </div>
        <pre className="code">{`claude mcp add --transport http twiggy \\
  https://twiggy-genie-five-pied.vercel.app/mcp \\
  --header "Authorization: Bearer twg_..."

> Find me something spicy under ₹300
  on Twiggy and order it.`}</pre>
      </div>
    </section>

    <section className="band cta">
      <div className="band-inner">
        <h2>Hungry? It takes one sentence.</h2>
        <div className="row">
          <button className="btn go" type="button" disabled={busy} onClick={() => go("/api/auth/demo", {})}>Try it without an account</button>
          <button className="btn line" type="button" onClick={() => toForm("signup")}>Create an account</button>
        </div>
      </div>
    </section>

    <footer className="foot">
      <span className="name"><Logo />Twiggy Genie</span>
      <span>A demo built for the India AI Open. No real food is cooked and no money changes hands.</span>
    </footer>
    </div>
  );
}

/** The refusal, played out when it scrolls into view: the request, the tool call, then the answer. */
function Refusal() {
  const [ref, seen] = useSeen<HTMLDivElement>(0.5);
  const [stage, setStage] = useState(3);
  useEffect(() => {
    if (calm()) return;
    if (!seen) return setStage(0);
    const timers = [setTimeout(() => setStage(1), 150), setTimeout(() => setStage(2), 900), setTimeout(() => setStage(3), 2300)];
    return () => timers.forEach(clearTimeout);
  }, [seen]);
  return (
    <div className="demo" ref={ref} aria-label="Example: Genie refuses a dish">
      {stage >= 1 && <p className="me">I want prawn curry</p>}
      {stage >= 2 && (
        <div className="genie">
          <details className="trace">
            <summary><span className={`dot ${stage === 2 ? "wait" : "no"}`} /><span>{stage === 2 ? "Adding to cart" : "Added to cart, refused: Prawn Curry contains shellfish"}</span></summary>
            <pre>{`add_to_cart({ "dish_id": "D0412" })\n→ ALLERGEN_CONFLICT`}</pre>
          </details>
          {stage >= 3 && <p className="text">Prawn Curry contains shellfish, which is on your allergy list, so I can't add it. Chettinad Chicken from the same kitchen is safe for you. Want that instead?</p>}
        </div>
      )}
    </div>
  );
}
