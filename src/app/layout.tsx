import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Syne } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const syne = Syne({
  weight: ["500", "600", "700", "800"],
  subsets: ["latin"],
  variable: "--font-syne",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LIQUID CHROME · Autonomous Audio Atelier",
  description:
    "Tell LIQUID CHROME the room and it plays the set: Bollywood, Punjabi, EDM, Hip-Hop & global party tracks that drop straight into the hook and crossfade seamlessly.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${syne.variable} ${jetbrains.variable}`}
    >
      <body className="min-h-dvh bg-ink font-sans text-[var(--color-white)] selection:bg-[#c4b5fd] selection:text-[#0a0a0c]">
        {children}
      </body>
    </html>
  );
}
