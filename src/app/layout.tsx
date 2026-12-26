import type { Metadata, Viewport } from "next";
import { Anek_Devanagari, Anek_Latin } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Anek is one type family drawn across Indian scripts, so Hindi replies match the English around them.
const latin = Anek_Latin({ subsets: ["latin"], axes: ["wdth"], variable: "--font-anek", display: "swap" });
const hindi = Anek_Devanagari({ subsets: ["devanagari"], variable: "--font-anek-hi", display: "swap", preload: false });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by saying what you want. Every dish is checked against your diet and allergies first.",
  applicationName: "Twiggy Genie",
  openGraph: {
    title: "Twiggy Genie",
    description: "Say what you want to eat. Genie checks every dish against your diet and allergies, and orders only when you say yes.",
    type: "website",
    locale: "en_IN",
  },
};
export const viewport: Viewport = { themeColor: "#4c1a47" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN" className={`${latin.variable} ${hindi.variable}`}>
      <body>{children}</body>
    </html>
  );
}
