"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Speech in and out through the browser's own engines: no audio reaches our server and no key is needed. */

export function useListening(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  const recogniser = useRef<any>(null);
  const callback = useRef(onText);
  callback.current = onText;

  useEffect(() => {
    const Engine = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Engine) return;
    const r = new Engine();
    r.lang = "en-IN"; // handles Indian English and most Hinglish
    r.onresult = (e: any) => callback.current(e.results[0][0].transcript);
    r.onend = () => setOn(false);
    r.onerror = () => setOn(false);
    recogniser.current = r;
    setSupported(true);
    return () => r.abort();
  }, []);

  const toggle = () => {
    if (on) return recogniser.current.stop();
    window.speechSynthesis?.cancel(); // do not transcribe Genie's own voice
    recogniser.current.start();
    setOn(true);
  };
  return { supported, on, toggle };
}

export function useSpeaking() {
  const [on, setOn] = useState(false);
  const enabled = useRef(false);
  const toggle = () => {
    enabled.current = !on;
    setOn(!on);
    if (on) window.speechSynthesis?.cancel();
  };
  const speak = useCallback((text: string) => {
    if (!enabled.current || !text || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, "$1 rupees"));
    u.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }, []);
  return { on, toggle, speak };
}
