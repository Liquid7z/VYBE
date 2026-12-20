"use client";

import { useEffect, useRef, useState } from "react";

interface ExitButtonProps {
  onExit: () => void;
  confirm?: boolean;
  label?: string;
  size?: "md" | "lg";
}

export function ExitButton({
  onExit,
  confirm = false,
  label = "END PARTY?",
  size = "md",
}: ExitButtonProps) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleTrigger = () => {
    if (!confirm || armed) {
      if (timerRef.current) clearTimeout(timerRef.current);
      onExit();
      return;
    }
    setArmed(true);
    timerRef.current = setTimeout(() => setArmed(false), 2500);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleTrigger();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  return (
    <button
      onClick={handleTrigger}
      aria-label={armed ? "Tap again to end the party" : "Exit to home"}
      className={`${
        size === "lg" ? "h-10 min-w-10" : "h-9 min-w-9"
      } flex items-center justify-center gap-2 rounded-full border font-mono text-[11px] font-medium tracking-wider transition-all duration-200 active:scale-95 ${
        armed
          ? "border-[#f5f0e8] bg-[#f5f0e8] px-4 text-[#0a0a0c] shadow-[0_0_24px_rgba(196,181,253,0.45)]"
          : "border-white/14 bg-white/[0.05] text-stone-300 hover:border-white/35 hover:bg-white/[0.1] hover:text-white"
      }`}
    >
      {armed ? (
        <>
          <span>{label}</span>
          <span className="opacity-65">TAP</span>
        </>
      ) : (
        <svg
          viewBox="0 0 24 24"
          className="h-3.5 w-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      )}
    </button>
  );
}
