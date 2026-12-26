"use client";
import { useEffect, useRef, useState } from "react";
import { rupees } from "./ui";

/** Drawings and small moving parts. Everything here is decoration: the page works the same without it. */

export const calm = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A masala dosa on a steel thali, with steam. Drawn by hand as SVG so it stays sharp and weighs almost nothing. */
export function Plate({ className = "" }: { className?: string }) {
  return (
    <svg className={`plate ${className}`} viewBox="0 0 320 250" role="img" aria-label="A masala dosa on a steel plate">
      <defs>
        <linearGradient id="steel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6f9fa" />
          <stop offset="0.55" stopColor="#c3cdd3" />
          <stop offset="1" stopColor="#eef2f4" />
        </linearGradient>
        <linearGradient id="dosa" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6c65b" />
          <stop offset="1" stopColor="#c47a26" />
        </linearGradient>
      </defs>
      <ellipse cx="160" cy="206" rx="132" ry="22" fill="#1d0a1b" opacity="0.35" />
      <ellipse cx="160" cy="164" rx="150" ry="66" fill="url(#steel)" />
      <ellipse cx="160" cy="161" rx="132" ry="54" fill="#dfe6ea" />
      <ellipse cx="160" cy="159" rx="132" ry="54" fill="none" stroke="#fff" strokeWidth="2" opacity="0.8" />
      {/* the dosa, rolled, crisp at the edge */}
      <path d="M52 170 Q140 88 252 98 Q270 118 250 138 Q160 144 84 190 Q56 190 52 170Z" fill="url(#dosa)" />
      <path d="M66 172 Q146 104 246 108" fill="none" stroke="#fde6a8" strokeWidth="5" strokeLinecap="round" opacity="0.75" />
      <path d="M84 190 Q160 144 250 138" fill="none" stroke="#9a5a17" strokeWidth="3" strokeLinecap="round" opacity="0.55" />
      {[[120, 140], [150, 124], [186, 122], [214, 116], [104, 160], [168, 138]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.6" fill="#a8651c" opacity="0.6" />)}
      {/* coconut chutney and sambar */}
      <g>
        <ellipse cx="232" cy="178" rx="30" ry="14" fill="#aab6bd" />
        <ellipse cx="232" cy="175" rx="26" ry="11" fill="#f6f3e4" />
        <circle cx="226" cy="173" r="2" fill="#2f6b34" />
        <circle cx="238" cy="177" r="1.6" fill="#8f2a16" />
      </g>
      <g>
        <ellipse cx="176" cy="196" rx="28" ry="13" fill="#aab6bd" />
        <ellipse cx="176" cy="193" rx="24" ry="10" fill="#d9772b" />
        <ellipse cx="170" cy="191" rx="8" ry="3" fill="#f0a44c" opacity="0.8" />
      </g>
      <g className="steam" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round">
        <path d="M118 108 q-12 -18 0 -34 q12 -16 0 -34" />
        <path d="M160 96 q-12 -18 0 -34 q12 -16 0 -34" />
        <path d="M204 92 q-12 -18 0 -34 q12 -16 0 -30" />
      </g>
    </svg>
  );
}

/** Shown while Genie is working: a small bowl with steam rising. */
export function Cooking({ text = "Finding something good" }: { text?: string }) {
  return (
    <div role="status">
    <p className="cooking soft">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden>
        <g className="steam" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M10 14 q-3 -4 0 -7" />
          <path d="M15 13 q-3 -4 0 -8" />
          <path d="M20 14 q-3 -4 0 -7" />
        </g>
        <path d="M4 17 h22 a11 9 0 0 1 -22 0z" fill="var(--brinjal)" />
      </svg>
      {text}
    </p>
    <div className="skel" aria-hidden><i /><i /><i /></div>
    </div>
  );
}

/** Chevron trail for the button that places an order. */
export const Chevrons = () => <span className="chev" aria-hidden><i /><i /><i /></span>;

/** The mark: a haldi bowl with steam. The same drawing is the favicon. */
export const Logo = () => (
  <svg className="logo" width="26" height="26" viewBox="0 0 32 32" aria-hidden>
    <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M11 14q-3-4 0-7" /><path d="M16 13q-3-4 0-8" /><path d="M21 14q-3-4 0-7" />
    </g>
    <path d="M5 17h22a11 9 0 0 1-22 0z" fill="var(--haldi)" />
  </svg>
);

export const Scooter = () => (
  <svg width="34" height="24" viewBox="0 0 34 24" aria-hidden>
    <rect x="3" y="4" width="11" height="9" rx="2" fill="var(--haldi)" stroke="var(--ink)" strokeWidth="1.5" />
    <path d="M6 18 h12 l5 -11 h4 l2 11" fill="none" stroke="var(--ink)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <circle className="wheel" cx="8" cy="19" r="3.6" fill="#fff" stroke="var(--ink)" strokeWidth="2" />
    <circle className="wheel" cx="28" cy="19" r="3.6" fill="#fff" stroke="var(--ink)" strokeWidth="2" />
  </svg>
);

/** Types a line out, the way the user would. Screen readers get the whole line at once. */
export function Typed({ text, delay = 600, onDone }: { text: string; delay?: number; onDone?: () => void }) {
  const [n, setN] = useState(text.length);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (calm()) return done.current?.();
    setN(0);
    let timer: ReturnType<typeof setTimeout>;
    const type = (i: number) => {
      setN(i);
      if (i >= text.length) return done.current?.();
      timer = setTimeout(() => type(i + 1), /[,.]/.test(text[i - 1] ?? "") ? 170 : 22);
    };
    timer = setTimeout(() => type(1), delay);
    return () => clearTimeout(timer);
  }, [text, delay]);
  return (
    <>
      <span className="sr">{text}</span>
      <span aria-hidden>
        {text.slice(0, n)}
        {n < text.length && <span className="caret" />}
        <span style={{ opacity: 0 }}>{text.slice(n)}</span>
      </span>
    </>
  );
}

/** A rupee amount that counts to its new value, so a changed total is noticed. */
export function Count({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (start === value || calm()) return setShown(value);
    let frame = 0;
    const began = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - began) / 450);
      setShown(Math.round(start + (value - start) * (1 - (1 - p) ** 3)));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{rupees(shown)}</>;
}

/** True once the element has scrolled into view. Used to start things when they are actually seen. */
export function useSeen<T extends Element>(threshold = 0.35) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, seen] as const;
}

/** A figure that counts up from zero the first time it is seen. */
export function Stat({ value, label }: { value: number; label: string }) {
  const [ref, seen] = useSeen<HTMLDivElement>(0.6);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (calm()) return;
    if (!seen) return setShown(0);
    let frame = 0;
    const began = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - began) / 1100);
      setShown(Math.round(value * (1 - (1 - p) ** 4)));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [seen, value]);
  return (
    <div className="stat" ref={ref}>
      <b aria-hidden>{shown.toLocaleString("en-IN")}</b>
      <span><span className="sr">{value.toLocaleString("en-IN")} </span>{label}</span>
    </div>
  );
}

/** A band of words that drifts past. The second copy only exists to make the loop seamless. */
export function Ticker({ items }: { items: string[] }) {
  return (
    <div className="ticker">
      <div className="ticker-track">
        {[0, 1].map((copy) => (
          <div key={copy} aria-hidden={copy === 1}>{items.map((t) => <span key={t}>{t}</span>)}</div>
        ))}
      </div>
    </div>
  );
}

/** Chillies, curry leaves and mustard seeds drifting behind the hero. They follow the pointer a little, at different depths. */
export function Garnish() {
  const chilli = (
    <svg viewBox="0 0 60 34" width="60" height="34"><path d="M8 20 Q24 4 52 12 Q57 15 53 19 Q30 16 10 27 Q5 26 8 20Z" fill="#d8412b" /><path d="M10 22 Q26 10 48 13" fill="none" stroke="#f08a72" strokeWidth="2" strokeLinecap="round" /><path d="M52 13 q5 -6 7 -9" fill="none" stroke="#2f7d3a" strokeWidth="3.5" strokeLinecap="round" /></svg>
  );
  const leaf = (
    <svg viewBox="0 0 54 26" width="54" height="26"><path d="M3 13 Q26 -6 51 13 Q26 32 3 13Z" fill="#3f9a4c" /><path d="M6 13 H48" stroke="#256b31" strokeWidth="1.6" /></svg>
  );
  const seeds = (
    <svg viewBox="0 0 40 30" width="40" height="30" fill="#f4b81c">{[[6, 8], [20, 5], [33, 12], [13, 20], [27, 24]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3" />)}</svg>
  );
  return (
    <div className="garnish" aria-hidden>
      <i className="g1">{chilli}</i><i className="g2">{leaf}</i><i className="g3">{seeds}</i><i className="g4">{leaf}</i><i className="g5">{chilli}</i><i className="g6">{seeds}</i>
    </div>
  );
}

/** Twelve bits of haldi and brinjal paper, thrown once when an order is delivered. */
export const Burst = () => (
  <span className="burst" aria-hidden>
    {Array.from({ length: 12 }, (_, i) => <i key={i} style={{ "--a": `${i * 30}deg`, "--d": `${38 + (i % 3) * 16}px` } as React.CSSProperties} />)}
  </span>
);
